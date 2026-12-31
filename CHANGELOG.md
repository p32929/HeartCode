# Changelog

What changed in each version of HeartCode, newest first.

## 0.1.302 (2027-01-01)

- **Alt+←/→** jump a word back or on, and the cursor shows there at once. Option+←/→ (sent as Alt+B/F by many
  terminals) moved without the screen showing it; Alt+← sent as an arrow didn't move at all.
- **↑/↓ through earlier messages** go one message a press, a long one too (not line by line through it). Once you move
  inside a recalled message (←/→ or typing), ↑/↓ go by its lines, and past its first line on to the message before it.

## 0.1.301 (2027-01-01)

Settings page, **Models**: each row's buttons (Test, Request, Edit, ✕) are on one line again; 0.1.299's spacing let
them wrap, so a row's ✕ sat over the next row's buttons. A three-digit place (#149) no longer runs into the name.

## 0.1.300 (2026-12-31)

**Ctrl+C** with text in the input still clears it, but it's no longer lost: **↑** brings it back to carry on typing
(as Esc Esc already did). An answer to a question (a key, a name) is never kept.

## 0.1.299 (2026-12-31)

Settings page spacing, every page checked (measured at desktop, laptop and phone widths):
- **Tests**: Test all and the link beside it no longer touch (every row of buttons and links keeps a gap).
- **Skills**: a long skill name is cut with … so its tag ("typed + model") always shows whole.
- **Models**: the Works? result keeps a little room before the row's buttons.
- **Each page's title**: its buttons (Reset to defaults…) line up with the cards' right edge.
- **Logs**: the size on disk sits on the right, by Reset, not in the middle of the title.
- **When a model fails**: "Learn from each model's track record" is a row like the ones above it (a line, the same
  room). **Export**: "Include API keys" has its line and room again.
- A card's first row right under its title (no description between) gets some room.
- **Settings files**: "Start from the example" no longer sits on the text before it.
- **Phone**: each provider's buttons go under its name instead of over it; toolbars wrap instead of running off the
  screen; the theme button no longer covers the tabs.

## 0.1.298 (2026-12-31)

Settings page, **Mode & workers** says who does the jobs: with no workers picked, the orchestrator models do every job
themselves, and the Workers row now says so, naming them ("Now: the 3 orchestrator models do the jobs too (…)").
"none picked" and "orchestrator" did the same thing, so the Workers dropdown has one choice for it: **the
orchestrator's models** (or the workers you picked). In **Who does what** the Worker column shows them faint in both
cases, with a line saying why.

## 0.1.297 (2026-12-31)

**/select_model**: Alt+S says **✓ Saved for this project** on the screen itself, in green, for a moment before it
closes (then the one-line summary of what's in force stays above the input).

## 0.1.296 (2026-12-31)

**/select_model** keys that do what they look like: **Tab** (or ←→) goes to the other tab, even with a search typed
(it used to switch the mode); typing always searches, spaces too; **Enter** picks or unpicks the model under the cursor
(or chooses the row); **Alt+S** saves; **Alt+M** switches the mode; **Esc** clears the search first, then closes. The
bottom lines say what each key does right where the cursor is ("Enter pick nemotron-lite", "Tab Workers tab", "Alt+S
save changes", "Esc clear search"), and wrap on a narrow terminal instead of being cut.

## 0.1.295 (2026-12-31)

Settings page, Mode & workers: hovering "N picked" or the Workers dropdown no longer pops up a list of every
picked model.

## 0.1.294 (2026-12-31)

Settings page, **Who does what** with workers set to "orchestrator": the Worker switches were all off and couldn't be
turned on. They now show the orchestrator's picks, faint, with a line saying why. Changing one (or the column head)
makes a workers list of your own, starting from those picks.

## 0.1.293 (2026-12-31)

Settings page, **Who does what**: each column head (Orchestrator, Worker, Answers) now has a checkbox that turns the
column on for every model shown, or off when all of them are on. Search "free" or tick "Picked only" first to act on
just those. One save; picks already there keep their order, new ones go after them.

## 0.1.292 (2026-12-29)

The orchestrator's jobs, after Nibedita:

- **Levels by what's left to figure out**, no longer by topic: nothing (Quick), known steps (Everyday), how to do it
  (Build), what good even means (Expert). Between two: the lower when a mistake would show at once.
- **A model that can't run isn't bad work.** A refused key, no access, no such model, no credit, a CLI not signed in or
  at its limit: another model of the same level takes the job. Nothing goes on its track record, and no two-at-once or
  level up follows. Before, a 401, 403 or 404 counted as failed work.
- **It's remembered.** It comes later (never out) for 30 minutes, or as long as its provider says; a refused key puts
  that provider's other models later too. Kept in `~/.heart/out.json`, so a restart or another tab doesn't try it first.
- **Why that level:** the job's card and `job_start` (`level_why`) say it in the orchestrator's words.

## 0.1.291 (2026-12-29)

`/select_model` redrawn as a screen of its own, easier to read and to use:

- **Clearer layout.** The mode sits on top, with what it means. Each tab says what's in force there, so you see the
  other tab's state without switching. The tab shown is underlined, and the three choices show ● for the one in
  force. The search sits right above the models, since it only searches them. The box is wider and stays the same
  height while you type.
- **Models in columns:** name, provider, what it can do. The model answering now says so, and a name two providers
  share shows as provider/model. Picked models stay where they are: the number (workers ✓) and the name stand out.
  When another choice is in force, the picks are kept but shown faint, so nothing on screen claims they're in use.
- **Order.** "These models" lists the picked ones in order. Alt+↑↓ on a picked model moves it earlier or later in the
  order they take over, and the row doesn't move.
- **The cursor doesn't jump.** It stays on its model when you clear a search, when a search briefly hid that model,
  and when you switch tab or mode. ↑↓ stop at the ends: ↑ on the first choice no longer lands on the last model.
  PgUp/PgDn and the mouse wheel move through the list.
- **Unpicking the last model** brings back the choice you had before (it used to switch to automatic).
- **Shorter keys line.** The ←→ and Tab hints sit beside what they change. "Nothing matches" says how to search again.
- **One-line save message:** "✓ Saved for this project · orchestrator: … · workers: …". It names at most three
  models, then "+N more".

## 0.1.290 (2026-12-29)

`/select_model`: picking a model no longer moves it out of the list. Every model stays where it is in your list; the
picked ones are marked in place (numbered in the order they take over; workers ✔), and "These models" names them.

## 0.1.289 (2026-12-29)

`/select_model`, Workers tab: **The orchestrator's models** (was "None"). The jobs go to the model(s) picked on the
Orchestrator tab, and the line names them ("they do the jobs too: qwen4…"), following that tab as you change it.
It's what no workers picked always meant; now it says so. After switching tabs, the cursor starts on the choice in
force for that tab (it started on the first row).

## 0.1.288 (2026-12-29)

`/select_model` (and `/mode`, `/workers`) change only the project they're typed in, never every project. The
"Save for" line and Alt+G are gone; the screen says "For this project only. Every project: /settings → Mode &
workers". Every project is set on the settings page alone.

## 0.1.287 (2026-12-29)

`/select_model` redesigned: tabs, picked first. The two-column screen was hard to read.
- On top: **Mode** (Orchestrator · Manual, Tab) and **Save for** (This folder · Every project, Alt+G), the one in
  force lit.
- **A tab per role** (←→): Orchestrator and Workers in orchestrator mode. Manual mode has no orchestrator or
  workers: one list, **Models**, the ones that answer in turn.
- Each tab: three plain choices (Same as every project, HeartCode picks the best / None / All of them, These
  models), then **Picked**: the models picked, numbered in the order they take over. Then **All models**: the
  rest, flat, with the provider beside each, filtered as you type. No folding, no ●○◉· columns to decode.
- Picks keep the order you pick them in, which is the order the next takes over when one fails.
- Typing searches the models only; the cursor no longer jumps to a choice row whose name happens to match.

## 0.1.286 (2026-12-29)

`/select_model` is one screen for the mode, the orchestrator, the workers and manual mode's models, for this
folder or every project.
- **The mode** at the top (Tab switches). Orchestrator mode has two columns, **Orchestrator** and **Worker**;
  manual mode one, the models that answer. ←→ switches the column ticked with Space (shown in brackets).
- **Per column, one of three:** *Same as every project*, *Automatic*, or *Choose below* (ticking a model chooses
  it). *Automatic* in a folder now means HeartCode picks there even when a global orchestrator is set. Before,
  "auto" silently went back to the global pick.
- **Enter saves what's on the screen, wherever the cursor is.** Alt+A then Enter on the "auto" row used to throw the
  ticks away. The "Use X, or the N ticked?" question is gone. Esc saves nothing.
- **Alt+G: this folder or every project.** Every project writes the global choice, the same one the settings page
  shows. Saving prints one line with what's in force, and says when the folder's own picks win over it.
- **`/mode` and `/workers`** open the same screen at their part. Typed forms: `/select_model mode manual`,
  `/select_model workers: a, b`, `/select_model orchestrator: a`, `/select_model auto`, `/select_model global`.
  `/workers none` (or `all`, `auto`): no workers for this folder, whatever the global pick.
- The status bar says where the orchestrator comes from: `(2 picked · this folder)` or `(· every project)`.
- Truthful text: no workers picked means the orchestrator's own model(s) do every job. The `/workers` help said
  "all (the default)" and some lines said "any of yours"; both were wrong.
- Without the full screen (a plain terminal), the old numbered pickers stay.

## 0.1.285 (2026-12-25)

A crash is always written down, and the terminal says where. Files and replies that are not the expected shape no
longer crash HeartCode.

**Where to look**
- Every crash is written to `~/.heart/crashes/<run>.log`, with its stack, whatever logs are switched on (also with
  `HEART_LOG=off`). API keys are hidden. The newest 20 runs' files are kept. With `--temp` they go to the system's
  temp folder (`heart-crashes-<you>`), so they outlive the run.
- The terminal gives that file's path and /settings → Logs, which has a new **Crashes** tab. This covers the engine
  being started again, HeartCode stopping (said after the terminal is restored), `-p` (on stderr), a task or command
  that fails on a bug, and an error of its own while the errors log is off.
- An engine that keeps dying (more than 3 times in 30 s) is no longer started again for ever: HeartCode stops and
  says why.
- Unhandled rejections are said once instead of only reaching a log that is off by default.

**No longer crashes**
- A config, theme, keybindings, sessions index or other settings file holding `null` or the wrong kind of value.
- A session file edited by hand, cut short or from an older version (missing turns, empty messages, no date).
- A model reply with a null body, thinking sent as an object, tool call arguments sent as an object, or half a tool
  call.
- A null line or message from an MCP server, an editor (ACP), a stream-json caller or the page checker.
- A bug in drawing, a mouse click or a paste: said once, and the keys keep working.

## 0.1.284 (2026-12-25)

Disk use: see and open what HeartCode keeps, not only its size.
- **Show** on each kind lists what's in it, biggest first, with its size and when it last changed. Sessions and
  saved web pages are listed per project. A folder opens in place (‹ Back); past 100 items, **Show all**.
- **View** shows a file in the page: text (JSON laid out, compressed session parts opened) up to its first half
  MB, and images as they are.
- **Open folder** opens it in Finder, Explorer or your desktop's file manager (the system's own `open`,
  `explorer`, `xdg-open`). Over SSH, or with no file manager, the path is copied instead and the page says so.
- Only HeartCode's own folders can be listed, shown or opened, even through a link.
- Fix: the temp folder was found twice on macOS (`/var` is `/private/var`), so its sessions counted twice in Disk
  use and the cleanup after an update went through it twice.

## 0.1.283 (2026-12-25)

- **↑ pressed while HeartCode was still starting no longer fills the screen with errors.** The place in your
  earlier messages was only set at the first prompt, so ↑ or ↓ before it emptied the input box into nothing
  and everything that read it failed. It is set from the start now; an early ↑ recalls your last message.
- **An error of HeartCode's own says where the rest of it is**: the errors log's path (and /settings → Logs),
  or, with that log off (the default), that it was not logged and where to switch it on. The same error is said
  once, not on every frame.
- **The screen's own lines reach the logs.** With a log switched on, the screen's errors and crashes, and the
  messages you type, were not written: the main thread never learned which logs were on. It does now.

## 0.1.282 (2026-12-23)

A session's parts are kept gzipped, and what is already on disk is converted on update, with nothing lost.
On a copy of real sessions: the parts of one long session 728 MB → 151 MB; converting them took 15 s; every
session loaded identically before and after (every message, every screen line, every old conversation and
branch, opened whole and lazily).

How it is kept:
- **`<id>.parts.gz/<hash>.json.gz`** holds each part (the conversation's older messages, the screen's older
  lines, the conversations from before each compaction, the branches, the files' earlier versions), gzip level 6,
  with node's own zlib. The name is still the hash of the part's JSON text, so a part is still written once.
  The session's own file `<id>.json` stays plain JSON.
- **A save never waits for a compression.** It writes a new part plain, as before; a worker gzips it right
  after. A save of a real 43 MB session: 4 to 5 ms before, 4 to 5 ms now. A `-p` run waits for the worker after
  its result is out.
- **Read either way, for good.** Every reader goes through one helper (resume, the screen's older lines,
  /rewind, /tree, /fork, /export, the cleanup): a plain part, a compressed one, or one the cleanup moved.
- **An older HeartCode running beside this one can't lose anything.** It only knows `<id>.parts/*.json` and, at
  every save, deletes what is in that folder and its session doesn't name. So the compressed parts are in a
  folder it never looks in; each part's old name stays in `<id>.parts` as a small marker that isn't JSON (the
  old version then neither writes an empty part in its place nor forgets it, and reading it fails loudly); and a
  session with parts names one marker that an older version reads when opening it, so it says it can't open the
  session rather than open it without its parts and save that. A session with no parts is as readable to older
  versions as ever.

The conversion (the cleanup after an update, in a worker, in `-p` runs too, never in the way of the start):
- **Safe order, part by part**: the gzip is written to a temp file, put on the disk (fsync), renamed in; read
  back, decompressed and compared with the plain part (sha256 of all of it); only then is the plain part given
  up. A `.gz` that is damaged or isn't that text is written again, never trusted.
- **Stopped anywhere, everything is readable** (the plain part is read while it is there), and the next start
  goes on. Running it twice changes nothing.
- **A session written to in the last hour is in use**: left, and done at the next start.
- **From any older version**: every step runs, in order (0.1.276 straight to this one included).
- **Sessions are found in every folder HeartCode knows** (the folders it was opened in, the ones it has
  snapshots of), not only the index of sessions, which is younger than most sessions. The first cleanup
  (0.1.280) went by the index alone and missed them; it runs once more over the rest.
- The notice ("HeartCode cleaned up … of old data") counts what the compression saved.

The first cleanup's steps, held to the same bar (write the new thing whole, check it, only then let go of the
old; safe to stop; safe to repeat):
- **A session file that can't be opened is no longer deleted** (0.1.280 deleted one untouched for a week). It is
  counted and left: nothing that might one day be read is removed.
- **A part the cleanup rewrote**: its new part is read back and checked, and compressed, before the session's
  file names it; the old name then leads to it, and a save that still names the old one keeps the new one (a
  HeartCode that had the session open could, at its next save, have deleted the new part).
- **Deleting a one-off run** removes its parts and outputs first and its file last, so a stop half way is
  picked up again; parts left by a run whose file is gone are removed.
- **config.json and sessions.json** are written whole (a temp file, renamed) and only if nobody wrote them since
  they were read; a session whose index line went puts it back at its next save.

Still as it was: a session file bigger than a string can be (one here is 581 MB, a branch's screen full of
binary output) can't be opened or converted; it is left where it is.

## 0.1.281 (2026-12-23)

The settings page: one page per feature. Before, a sidebar item could hold several pages stacked
("Import, export & files", "Tools", "Look & notifications", "Behavior & prompt").
- The sidebar has 19 items under five headings: Models, How it works, Tools, Look, Your data.
- Each item opens one page: Web search & browser, MCP servers, Skills, Behavior, System prompt, Appearance, Status
  bar, Notifications, Voice input, Logs, Import & export, Disk use, Settings files…
- Old addresses (#tools, #look, #logs, #data) still open the matching page.
- The guide the model reads about the settings page names the new pages (it still named the old "General" and
  "Advanced" pages), and the mouse hint points to Appearance.

## 0.1.280 (2026-12-23)

A cleanup, once, of what older versions left behind. 0.1.279 stopped making it; this removes what is already
there. It runs at the first start after the update, in a worker beside whatever you do: the start and a `-p`
answer never wait for it. In a session with a person and in a program's run alike (one that only ever runs
`heartcode -p` gets no other cleanup). One HeartCode at a time (a lock); a run killed half way is done again at
the next start, and every step is safe to repeat. On a copy of real data: 1.51 GB before, 0.38 GB after, in 6 s.
- **Session files of `-p` runs in temp folders go**, with their parts and saved outputs: the one-off runs only
  (an id HeartCode made, one message at most, no screen, never named, rewound or gone on with), and none from
  the last hour. meta.json and numbers.json beside them follow, and sessions.json loses the entries whose file
  is gone. Sessions in a project's own folder are never deleted here.
- **A session file nothing can open** (bigger than a string can be, or not JSON) that wasn't touched for a week
  goes: it was never listed. One such file here was 581 MB.
- **Screenshots stored inside old sessions become pointers**, as in a running session since 0.1.279: but only
  when the very same image is still a file on disk (compared byte for byte); the newest 4 stay; one whose file
  is gone stays in the session. The old conversations kept for /rewind and the branches kept for /tree are gone
  through too, and a branch saved before the screen's log went in parts gets it in parts, shared with the other
  branches (one session with 12 branches: 728 MB to 328 MB). The session's file is written whole (a temp file,
  renamed) and only if nothing wrote to it meanwhile; a HeartCode that still has the session open finds every
  part by its old name. /resume, /rewind and /tree read the same as before.
- **Profiles that hold nothing go** (7,011 of 7,171 here); one with anything learned or set by hand is never
  touched. **Helper marks of models no longer in your list** go from config.json.
- **Said once, to a person**: "HeartCode cleaned up 1.3 GB of old data it no longer needs · /settings → Disk
  use", when at least 10 MB went. Never in a `-p` run; a cleanup done there is said in your next session.

## 0.1.279 (2026-12-23)

Less waste. An audit of what HeartCode does that nobody needs found 18 things; all are fixed here. Measured on
real data where it could be.

Requests and sessions:
- **Old screenshots are no longer sent again with every request.** An image (a screenshot from an MCP tool or the
  browser, a picture given with a message) stayed in the conversation whole, as base64, for good. Once there are
  more than 8, all but the newest 4 become a line saying where each is saved, and the model reads one again
  with read_file when it needs it. Nothing is lost: an image with no file yet is saved first. A real session with
  27 screenshots: 43.3 MB a request before, 9.1 MB after.
- **A session is no longer written whole every few seconds.** The conversation goes in parts of 40 messages,
  each written once; a save writes the newest messages only. The same session: 43.4 MB a save before, 1.9 MB
  after. Old session files open as before and are in parts from their next save. meta.json is written when a
  session's title or message count changes, not at every save; sessions.json is read once per session, not at
  every save.
- **The conversation before a compaction** (kept for /rewind) goes to its file at once, not held in memory for
  the rest of the session. /fork of a compacted session keeps its old conversations.
- **`-p` in a temp folder writes no session file.** A one-off question asked from the system's temp folder has
  nothing to come back to; a tool doing that left 4,300 session files (73 MB) in a day. A run that names its
  session (`--session-id`) or goes on with one (`--resume`, `--continue`) is kept, as is every run anywhere else.

Before every request:
- **The settings check no longer looks at every model's profile.** It ran before each request and after each
  tool call and did a stat of every file in `~/.heart/models`: 30.7 ms with 7,171 profiles, 0.07 ms now. The
  model in use still checks its own profile, and the file watcher tells of the others. config.json is read
  again only when its time or size changed (2.5 ms each time before).
- **A model's profile is a file only when it holds something**: a measured window, a token ratio, a provider's
  refusals, an image test, or what you set by hand. One that only repeats models.dev is made when asked for.
  Of 7,171 profile files here, 160 held anything.
- **Helper marks are kept only for models in your list.** A model taken off the list left its mark in
  config.json for good: 3,328 marks for a list of 148 made the file 261 kB (29 kB without them). Your marks for
  the models in the list stay as they are.

While it works:
- **A command that only reads** (ls, cat, git status, grep) no longer has the whole project listed and every
  file's time checked before and after it.
- **Saved web pages**: only each page's header is read to list them (for every message, and after every page
  saved). Each page was read whole each time.
- **The orchestrator's watch** asks a model whether a worker is on track only when the worker has nothing new
  to show since the last check: no file changed, no command that worked. It asked every minute for every job.
- **The wrap-up** makes no request after a task that only ran commands that worked the first time: there is no
  page or file to judge and nothing that cost time to note.
- **The summary for compacting** is made ahead from 80% full, not 70%: fewer summaries made for a conversation
  that ends before it's compacted.

In the background:
- **A tab with nothing going on** has its status looked at every 5 seconds, not every 0.3.
- **The settings page's server** doesn't build the page's whole state when a file changes and no page is open.
- **A project's language servers stop** when its last tab closes. They ran until HeartCode quit.
- **The update check runs once**, not once per tab (npm every hour, the installed version every minute).
- **A background command's log** goes three days after anything last wrote to it. The cleanup went by whether
  the process number of the HeartCode that ran it was still in use, and another program reusing that number
  kept the log for good. A command still running has its log kept fresh.

Not changed: a command that may change files still has the project gone through, with the text of its files
kept in memory for the diff and /rewind; the screen's log of a running session is still held whole.

## 0.1.278 (2026-12-23)

See and delete what HeartCode keeps on disk. Before, you could only find out by looking in `~/.heart`.
- **Disk use** (settings page → Import, export & files): the total, then each kind of data with its size:
  snapshots (**Clean now**), saved tool outputs (**Delete all**), background commands' logs (**Delete
  finished**: a command still running keeps its log), pasted text (**Delete**), logs (**Delete all**). Sessions,
  saved web pages and settings show their size and where they are. Sizing and deleting run in a worker.
- **A notice in the terminal** when HeartCode's data passes 2 GB, and again only when it has doubled since the
  last notice (a cleanup counts). It tells you the size and where to look. It never deletes anything itself.
  Only in a session with a person: -p and editors never show it.

## 0.1.277 (2026-12-23)

Leaner snapshots, and HeartCode cleans up after itself. The snapshots kept for /rewind (`~/.heart/snapshots`)
grew without end: nothing was ever packed or removed, and a huge file left a 1.3 GB temp file behind at every
message.

What isn't saved:
- **A model decides, not a size limit.** The first time HeartCode works in a folder, one of your cheap models
  looks at it once, in the background (the entries at its top, file types, the biggest folders and files, its
  .gitignore; names and sizes, never contents): is the folder worth snapshots at all (code, documents or
  configs being worked on: yes; downloads, media, datasets, a folder with no code: no), and what in it to leave
  out (downloaded installers and archives, disk and game images, build outputs, binaries, caches, other tools'
  stores, datasets, videos). Each path left out is kept with its one-line reason (the store's exclude list, and
  the settings page). It looks again only at what's new, when something new and big appears. The message never
  waits for it: the first snapshot does, in the background, until a tool wants to change something; then it's
  taken at once and what the model leaves out is taken out again afterwards. No model reachable: the defaults
  as before (.gitignore, node_modules, dist, build).
- **What you ask to keep is kept**: "keep assets/ in the snapshots" (the setting `snapshot_keep`, this folder's:
  paths, or `all` for a folder found not worth it).
- **Runs by a program** (`-p`, `--acp`): no snapshots. The conversation is still saved (`--continue` works).
- **Temp folders** (the system's and the user's, /private/var/folders on macOS): never.

What is cleaned, in a worker in the background (git at the lowest priority), a few seconds after each start,
every four hours, and right after a session is deleted or something is newly left out. Only HeartCode's own
folders, never a project's files or its .git:
- **git's leftover temp files** (`tmp_pack_*`, `tmp_obj_*`, lock files) older than an hour.
- **Deleted sessions' snapshots**: their names go and what only they held is really removed (repack and prune),
  also when the session's file was deleted by hand. A fork keeps its own copy of the names.
- **Everything is packed** (with deltas) once loose objects pile up: 30 versions of a 273 kB text file take
  315 kB instead of 4.6 MB.
- **Newly left out files are dropped from the stored snapshots too**: each snapshot is made again without them,
  under the same name, so /rewind still puts back everything that's kept (what's left out is left alone on disk,
  as node_modules always was).
- **Stores of folders that get no snapshots** (not worth it, temp, no session left): removed.
- **Saved tool outputs and screenshots** (`~/.heart/outputs/<session>`) go with their session; a helper's now
  go in its session's folder (they had one each, never deleted). Background commands' logs go three days after
  the HeartCode that ran them.
- **The cause of the temp packs**: git is no longer killed after 60 seconds in the middle of a huge add. The
  message goes on without that one snapshot, git finishes, and the next snapshot is quick. A git that is
  stopped has its temp files removed at once.

No races: one thing at a time per store, over the engine, the workers and several HeartCodes at once (a lock
file with the holder's process and the git it started; one left by a process that is gone is taken over). A
snapshot or /rewind never runs under a cleanup: it asks a running cleanup to stop, and gets its turn.

Settings page, Import, export & files: **Snapshots**, with each project's size, what's left out and why,
**Clean now** and **Delete snapshots**.

## 0.1.276 (2026-12-22)

Settings page, one look throughout:
- **Web search & browser**: the Browser card is full width like Search engines, and Mute HeartCode's browser is in
  it (Reset to defaults on that page mutes it again).
- **Every section of a page** has the same gap and divider before it (Look & notifications' Appearance and Voice
  sat right under the cards above).
- **Every card's title has its icon** (half of them had none).

## 0.1.275 (2026-12-22)

- **Mute HeartCode's browser** is a switch on the settings page (Behavior), on by default: off, the pages and
  games HeartCode opens to check play their sound. It counts from the next browser HeartCode starts.

## 0.1.274 (2026-12-22)

- **HeartCode's headless browser is muted**: a page or game it opens to check (the browser tool, the page check,
  the UI look) never plays sound on your speakers.

## 0.1.273 (2026-12-22)

- **Fix: two helpers or jobs at once could fail** with "Cannot read properties of undefined (reading 'thinkMark')":
  a helper's held-back thinking was printed through the screen's thinkBlock called without its object (since the
  engine moved to a worker, 0.1.271). The jobs then "failed on every model".
- Tested under heavy load (64 processes burning all 8 cores, plus disk writes): Esc twice still stops a reply, a job,
  a helper, three workers and a command in 0.3-1.1 s, and keys still show in about 50 ms.

## 0.1.272 (2026-12-22)

- **Esc twice stops everything at once, tested**: an orchestrator job whose worker is still answering, a helper,
  three workers of one job (`items`), and a command a worker runs all stop in about 0.3 s, and the screen no longer
  shows them at work. The once-a-minute check on a worker now stops with its job (it could finish, and print its
  note, up to a minute later).

## 0.1.271 (2026-12-22)

**The screen never waits: HeartCode's engine runs in a worker thread.** The main thread now owns only the terminal
(`src/host.js`: drawing the screen, keys, mouse and pastes, the alternate screen, tabs, signals, the process's exit).
Everything else runs in one worker thread, the engine (`src/engine.js` → `src/app.js`): the App, the Session and its
tools, model requests and streaming, compaction, reviews, chores, the orchestrator's jobs, memory and research,
rankings, sessions on disk, log pruning, the settings page's server. Headless (`-p`), `--acp`, `heart models` and the
other subcommands run in the worker too (the main thread passes stdin and stdout through): their output is unchanged.
- The two threads share nothing: the engine's `ui` is a proxy (`src/remote-ui.js`) that sends what to draw in order
  and asks its questions (permissions, pickers, ask_user, the prompt) as requests with ids; what the screen draws
  from (the status bar's items, the header, the plan, helpers and jobs at work) is pushed as it changes; what the
  engine reads of the screen (the permission level and switches, the screen's lines for the session file, where a
  message starts) is pushed the other way. Esc and Ctrl+C are a message to the engine, which aborts its work at once.
- Tabs keep working side by side (each tab's App in the same engine thread), the settings page's live apply too.
- A crashed engine is started again and each tab's conversation goes on from its last save; the screen says so.
- Quitting ends the engine first (its exit hooks stop MCP and language servers and background commands), then the
  process: nothing is left running. The kill guard still protects HeartCode's own PID (threads share it).
- Measured (test/9-worker.test.mjs, `npm test -- --only worker`): the main thread's longest event-loop stall while a
  reply streamed and the settings page built its state for 1,500 models: 28 ms (was 219 ms); in a 30-message session
  with big tool results, then `/compact`: 72 ms (was 144 ms; most of it the screen's own drawing of 5,000 lines).
  A key typed meanwhile shows within the terminal's own polling (~50 ms). Esc Esc stops a reply in flight in ~300 ms.
- Startup: the header is drawn before the engine has loaded (sooner than before); `heart --version` loads only the
  version. The prompt is live once the engine is up (about as before).
- New tests: the screen live while the engine is busy, Esc Esc, two tabs at once, a question answered while another
  tab streams, Ctrl+C mid-command leaving nothing running, an engine crash recovered, headless in the worker.

## 0.1.270 (2026-12-22)

**No more freezes: slow file work runs in workers.** Searching a big folder (45 GB of Documents) ran on the main
thread: the screen stopped drawing, keys and Esc did nothing, for minutes. Now every slow file job runs in a worker
of its own (`src/work.js`, `src/worker.js`, `src/files.js`), in the full screen and headless alike:
- **search** (git's search, then reading the files), **listing files** (the list_files tool, a folder of any size),
  **walking the folders**, **the files' state** before and after a message, **the project map** (reading every code
  file), **copying the project** (two models on one job, the check before a change), the `@` file completion's list,
  guided mode's file list.
- **Esc stops them at once** (the worker is ended); a copy stopped half way is removed.
- **No races**: each job has its own worker and shares nothing; the folders at a message's start are taken in a
  worker, and a folder made after the start still counts as new; the `@` list is refreshed one at a time.
- Measured: searching all of Documents, the main thread's longest pause was 13 ms; Esc stopped it at once.

## 0.1.269 (2026-12-22)

**Faster, smarter, better: 17 changes.**
Faster:
- **Search covers every file** of a project (it stopped at the first 2,000, so big projects got false "no matches"),
  with git's own search for plain words; each match comes with 2 lines around it (`context`).
- **The system prompt's start stays the same** across messages (the project map and root list as first shown, until
  compacting), so a provider's cache, local vLLM's prefix cache too, keeps working.
- **The summary for compacting is made ahead**, in the background from 70% full: at 85% the swap is instant.
- **Language servers start with the session**; an edit waits at most a second for their report (a later one comes
  with the next tool result).
- **Each model's real speed is remembered**: between two about as good, the faster goes first.
- **Lookups start while the reply is still coming** (a call is whole once the next begins).
Smarter:
- **Workers get the project map, conventions and check commands**, and HeartCode runs the checks after a worker's job.
- **A job's result says what was done**: the commands it ran and its changes, not only its words.
- **Two at once, both judged**: the better result is kept, not the first; with one model, it runs twice and is judged.
- **A failed command shows the code where it failed** (the project's lines at the file:line its error names).
- **Thinking effort by the job's level**: Quick and Everyday low, Build medium, Expert high (unless you set one).
Better quality:
- **Two workers on one file at once** are told, so neither undoes the other.
- **An edit's leftover markers** (`<<<<<<<`, `=======`, a fence around the whole file) that broke a file are taken out.
- **The only model, orchestrating, makes small changes itself** (2 files, 60 lines); bigger ones are jobs.

## 0.1.268 (2026-12-22)

**More at the same time.**
- **One job for many things.** The agent tool takes `items` (each folder, file, page…): one worker each, all at once,
  the answers together under each item. The orchestrator is told to use it for the same work on many things.
- **No more "Run N jobs at the same time?"** or "Try both at once?": several jobs just run together (Esc stops them).
- **Read-only commands in one reply run at the same time** (`ls`, `cat`, `du`, `git log`…), as file reads already did,
  when they run without asking.
- **The orchestrator always has its job tool.** A model rated small got only the core tools, so an orchestrator had
  to turn on its own main tool first (two failed calls on the local model).

## 0.1.267 (2026-12-22)

- SKILL.md: the model's file tools work anywhere on the computer but refuse `~/.heart` (`HEART_HOME`) outright.

## 0.1.266 (2026-12-21)

- **"This project or every project?"** When you ask HeartCode to change something that can be either (the mode, the
  orchestrator's, workers' or manual mode's models, permission switches, a new skill or MCP server), it asks you first,
  unless your message already said ("for all my projects", "just here"). Global-only settings (providers, theme,
  logs…) just change. No answer (Esc): nothing is changed.
- The mode, orchestrator, workers and manual models can now be set by asking (the manage tool), for this project or
  for every project (the same as the settings page's Mode & workers).

## 0.1.265 (2026-12-21)

- **Everything on the settings page is global.** Mode & workers (the mode, the orchestrator's models, the workers,
  manual mode's models) was kept in the project's `.heartcode/models.json`, so deleting that folder, or opening
  another project, lost it. It's now in `config.json` (`picks`), for every project, like the rest of the page.
- **The terminal's `/mode`, `/select_model` and `/workers` change only the project** they're typed in, and say so
  ("only this project · every project: /settings → Mode & workers"); they win in that project. The settings page
  shows when the project it was opened from has its own picks, with **Use these there too**.
- Picks an older version kept in a folder become the global ones the first time this version runs there.

## 0.1.264 (2026-12-21)

Fixes to 0.1.263's checks, found in a review:
- **Tests aren't run twice**: one the model ran itself and that passed after its change isn't run again by HeartCode.
- **The checks run fastest first** (by how long each took in this project before), each until one fails.
- **Not npm's placeholder** (`"no test specified"`, always failing) **nor a watch script** (it never ends); headless,
  where nobody can press Esc, a check gets 120 s.
- **A failure that was there before the change** isn't blamed on it: the same check runs on a copy of the project as
  it was, and only what's new goes back (all of it old: said, not sent back).
- **A small change** is at most 2 files and 60 lines (two big rewrites aren't small).
- **"Never came up" is right more often**: names in the system prompt (the project's root, its map) count as seen, and
  what a search looks for inside files isn't taken for a file name.
- **HeartCode's own folder** is protected however its path is written (a link, /private/tmp, Windows' letter case).
- **"Not there"** means a file, image or page that isn't there, not any "not found" in an error.
- **A stuck worker**: the orchestrator is asked once per worker, with less to read.
- **The core-rule reminder** comes each time another quarter of the model's window is used, not every 30 calls.

## 0.1.263 (2026-12-21)

**Faster and more accurate: the AI stops wasting your time.** A run where you typed "what do you see in this"
took 26 minutes: the system prompt said "you can see images" with no image there, the model made up an image and
a video file name, and searched the whole disk for it. Fixed at the causes, for any task:
- **Nothing untrue in the prompts.** "You can see images" is said only beside images you really attached. The
  prompts were checked one by one: "it isn't there" (after a real look) is an answer, not a failure; "never guess"
  is said once and says when to stop; a question is answered, not turned into work (unclear: it asks you);
  "research first" is the orchestrator's call, never a block (no internet: it goes on with what it knows); a
  repeated error is read before it's searched; "I can't" is sent to the web only when a program is missing.
- **Going round is caught.** HeartCode's own refusals and searches that find nothing count as finding nothing new
  (the stuck note at 8); a file name that never came up in your messages or any tool's result gets a note that it may
  not exist (nothing is refused).
- **A stuck worker:** the orchestrator decides whether it keeps going or the next model takes the job; with one
  model it keeps going, told to change its approach. The minute-by-minute watch now works with one model too.
- **Files anywhere:** the AI reads and writes files outside the project without asking (the "write outside the
  project" switch and the whole-disk search block are gone); HeartCode's own folder (your keys) stays off limits,
  and nothing may stop HeartCode.
- **Checks sized to the change:** HeartCode runs the project's test command itself after a change and tells the
  model only when it fails; a small change gets only the review (by a cheap, fast model), a feature all the checks
  (the review by the best-ranked model).
- **Smaller prompts:** the install rules, the team list and the todo tool's text come when needed, not with every
  message; a one-line reminder of the core rules every 30 tool calls in long tasks.

## 0.1.262 (2026-12-21)

- **Model scores, categories and levels now work exactly as Nibedita's** (ported from its `internal/rank`):
  - One category for every kind of job (code, bugfix, review, ui, shell, research, data, writing, other): a
    model's score is its overall one, from the rankings alone (its own results no longer move it; the
    orchestrator still tries models proven at a kind of job first). The five categories are gone.
  - **BenchLM is read as Nibedita reads it**: its overall score as it is (0 to 1, not percentiles; no category
    lists). A model it has is that score; any other model's mean of the other sources is put on its scale by a
    least-squares line fitted on the models both know (8 at least, and the line must rise; clamped 0 to 1);
    a model no source knows is the name guess. The line is fitted over every model your providers list (about
    0.8 s for 5,500, in the background in slices of 10 ms at most, kept in `~/.heart/rankings/fit.json`); until
    it is made the others' mean stands and no level is kept for it. BenchLM's older kept copy is fetched again.
  - **Five levels with Nibedita's names**: Unrated (no ranking knows the model; kept apart), Quick, Everyday,
    Build, Expert. A boundary belongs to the level above; a model moves only 5 points past one; a free model goes
    before a close one that is not. The orchestrator's job sizes are the same names (`small`, `medium`, `big`,
    `hardest` still work), its prompt uses Nibedita's descriptions of each, and a job may start at Expert.
    Unrated models take Quick's jobs when no Quick model can. `levels.json` is versioned (the old one is ignored).
  - **Level ranges** on Mode & workers (config `levelRanges`, default 35, 60, 80): three whole numbers 0 to 100
    in steps of 5, each above the last; a change applies at once, with no model held by the margin; part of that
    page's Reset to defaults.
  - Speed lists are left out of every score (there is no keyless speed source; Artificial Analysis needs a key).

## 0.1.261 (2026-12-21)

- **No workers picked: the orchestrator does everything.** In orchestrator mode with no workers picked, the
  orchestrator's own model(s) take the jobs and every side job (helpers, council, handoffs, image descriptions,
  reviews, chores, summaries); before, any of your models could. In manual mode the side jobs go to the models
  that answer, so with one model selected it does all of them and no other model is asked. One function,
  `sideModels()`, decides this for every picker. The settings page and the docs say so.

## 0.1.260 (2026-12-21)

- **BenchLM is one more source of model scores** (benchlm.ai's public leaderboard, no key): its overall score
  counts as a general ranking, its coding and agentic lists for those categories. Fetched daily like the others,
  kept in `~/.heart/rankings/benchlm.json`. (Artificial Analysis, the other source Nibedita uses, needs an API key.)

## 0.1.259 (2026-12-21)

- **`heart models --json` gives each model's price as its provider lists it**, in one shape whatever the
  provider calls it: `cost: { input, output }` in US dollars per million tokens (both 0: free; `null`: the
  provider doesn't say). SKILL.md documents it.

## 0.1.258 (2026-12-21)

- **`heart models --json` says what each model can do**: `tools`, `vision`, `thinking`, `audio`, `imageOutput`,
  `context`, `guessed` (nothing knows it: assumed), and its last test (`works`, `ms`, `error`, `at`), from its
  test, what you set, then models.dev. 5,000 models in under a second. Plain `heart models` is unchanged.
  SKILL.md documents the fields.

## 0.1.257 (2026-12-21)

- **Fixed: searching Providers for a provider's name found nothing** when none of its models had the word in
  them ("local"); a provider whose name or address matches now shows, as do the ones with a model that matches.

## 0.1.256 (2026-12-21)

- **A custom model can be deleted**: in a provider's models dialog, a model added by its name has **Delete**
  (after a confirm; it leaves your list too when it's in it).

## 0.1.255 (2026-12-21)

- **Providers show whether they use a key**: a key icon after the name (hover: the key, masked), or an open lock
  for one that answers without a key (a server on this computer, a free endpoint). Coding CLIs show neither (they
  use their own sign-in).

## 0.1.254 (2026-12-21)

- **A provider that's there already isn't added again**: the same name, or the same address with the same key,
  is refused with what to do ("edit it instead"); the same address with another key (another account) is still
  fine, and editing a provider is too.

## 0.1.253 (2026-12-21)

- **Add provider shows it's working**: the button turns into a spinner and "Adding…" ("Saving…" when editing)
  until the provider is saved, and can't be pressed twice.

## 0.1.252 (2026-12-21)

- **Dialogs close with a Dismiss button**, no cross: a provider's models, Mode & workers' models, a model's
  details, and the test result dialogs (were "Close"). Clear buttons no longer get an × icon.

## 0.1.251 (2026-12-21)

- **A provider just added opens its models' dialog at once**, its list asked of it then, to pick from (free,
  paid, all, by name).
- **Fixed: a provider just added sometimes showed no models**: a request for only what's kept (when the page is
  drawn) could be on its way when the real one was asked, and the real one was dropped; it's asked again once
  that's back.

## 0.1.250 (2026-12-21)

- **Add free, paid or all models**: a provider's dialog has All · Free · Paid · Price unknown (with counts), and
  Tick all shown takes what's shown; the Providers page has "Add the [free ▾] models of the ticked providers (or
  all that are on) to your list", which loads the lists it needs first. Free: the provider lists it at $0, or its
  name says free; paid: a price above $0, or the provider says it costs; the rest: price unknown.
- **opencode Zen's prices are read** from its model list (cost.text.input/output), like OpenRouter's and others'.

## 0.1.249 (2026-12-20)

- **Helpers are workers**: one list for both modes. In orchestrator mode the workers take the orchestrator's
  jobs; in manual mode #1's side jobs (a screenshot to look at, a review, a part of the plan). Every model is a
  worker unless you pick some (Mode & workers → Choose models…, now with an Answers and a Worker switch in manual
  mode); HeartCode gives each job to the best of them (tests, rankings, track record). The Helper column, its
  on/off switches and the job tags are gone; a run pinned with -m still has no other model.
- **README**: the settings walkthrough and screenshots follow the page as it is now (one page per thing, a
  provider's models in a dialog, Tests, When a model fails with its defaults, Mode & workers, the status bar's
  preview). **SKILL.md**: workers, the Tests page, a new message starting on the last working model.

## 0.1.248 (2026-12-20)

- **Reset to defaults** on each settings page with settings (Tests, When a model fails, Mode & workers,
  Permissions, Web search, Behavior, Appearance, Status bar, Notifications, Voice input, Logs): that page's
  settings go back to their defaults, after a confirm. What's yours stays: the model list and its order,
  providers, MCP servers, skills, prompts, Telegram's bot and chat, your SearXNG address.

## 0.1.247 (2026-12-20)

- **New defaults** (where you haven't set them): Give up 60 s (was 45), and a new message goes to the model
  that answered last (was #1). Stalled 60 s, "if one fails: switch model" and learning from each model's track
  record (on) stay the defaults.
- **Mode & workers: the models are in a dialog** (Choose models…): search them, "picked only", a switch per
  model (orchestrator and worker, or answers); only what matches is drawn (the first 200), so a list of
  thousands of models no longer freezes the page.

## 0.1.246 (2026-12-20)

- **A provider's models open in a dialog**: its **Models** button (or its row's arrow) shows them with a search,
  each as a checkbox, the name and "+ Add" or "✓ in your list"; click one to add it, or tick several and
  **Add N to your list**; add a model it doesn't list by its name. The Providers page stays a list of providers.
- **The settings page no longer slows the browser**: the icons for buttons were looked for again in the whole
  page (thousands of buttons in the lists) on every change; now only what's new is looked at, once. The Mode &
  workers page's table is built only while it's open, and only when what it shows changed.
- **The status bar's preview is the terminal's**: drawn the way HeartCode draws it (the theme's colors, the
  same items, " │ " between them, the right group at the edge, the least needed items dropped first when it's
  too narrow, a row too long split in two, never more than two rows), under the input, at 80 to 160 columns.
  The status bar's page uses the whole width.
- **Logs on a page of their own**; Import, export & files on another.

## 0.1.245 (2026-12-20)

- **Settings page, one page per thing**: the sidebar is ten plain items, no groups: Providers, Models, Tests,
  When a model fails, Mode & workers, Permissions, Tools (web search & browser, MCP servers, skills), Behavior
  & prompt, Look & notifications (appearance, status bar, notifications, voice), Logs & data (logs, import &
  export, settings files). Old links (#mcp, #statusbar…) open the page their part is on, scrolled to it.
- **Models are picked on Providers only**: open a provider and its models show as a checkbox, the name, and
  "+ Add" or "in your list" (and "custom" for one added by its name); tick some and **Add N to the list**, or
  add a model by its name. Models' **+ Add models** goes there.
- **No prices anywhere**: no Price column, no price in a model's details or info, no Free filter, no sort by price.

## 0.1.244 (2026-12-19)

- **Fixed: Refetch (and Refetch all) failed for every provider** with "The path argument must be of type
  string": the provider answered, but saving its list hit a name the folder picks' code had reused for
  something else. Lists load and are kept again (a test covers it).

## 0.1.243 (2026-12-19)

- **Refetch all** on the settings page's Providers & CLIs: every provider that's on is asked for its model list
  again, side by side, in one click, with the progress shown (one with its list switched off isn't asked).

## 0.1.242 (2026-12-19)

- **README**: the settings walkthrough follows the new page (the five setup steps, then the groups), with new
  screenshots of each step and of search (in docs/screenshots; provider addresses and local paths blurred).

## 0.1.241 (2026-12-18)

- **Settings page**: a page with one card (Behavior…) uses the whole width, like every other page.

## 0.1.240 (2026-12-18)

- **Settings page, part 4**: step 4 has a switch per model for who does what (orchestrator and worker, or the
  models that answer in manual mode), the picked ones first; each setup step ends with Back and Next.

## 0.1.239 (2026-12-18)

- **Settings page, part 3: the Models list in words.** The narrow icon columns are named (Tools, Thinks, Sees,
  and the LMArena ranks Code, Web, Vision), and clicking a model opens its details beside the list: whether it
  works and how fast, context, what it can do, price, ranks, track record, its role in this folder (or its helper
  jobs), where its info comes from, and its actions (test, a raw request, edit, make it #1, remove).

## 0.1.238 (2026-12-18)

- **Settings page, part 2**: Providers & CLIs is about providers only (switch, URL and key, refetch, edit, models
  they don't list); picking models is step 2's: Models' "+ Add models" opens your providers' models there, with
  model search, free only, sort by price and "Update model info" (models.dev). The setup steps get a tick when
  done; a "Needs attention" line shows failed tests, providers that can't list their models, or a missing step;
  a search box on every page (or press /) finds any setting, provider or model and jumps to it.

## 0.1.237 (2026-12-18)

- **Settings page, rebuilt in the order you set things up** (part 1): the sidebar is the 5 setup steps, numbered
  (1 Providers & CLIs, 2 Models, 3 Test the models, 4 Mode & workers or helpers, 5 Permissions), then the rest
  grouped by what it's for. General is split into Permissions, Behavior, Appearance, Web search & browser and Voice
  input; Advanced into Logs, Import, export & move and Settings files. The Models page's unlabeled bar is gone:
  mode, orchestrator and workers (or helpers) are on step 4, the tests and their wait on step 3, and what happens
  when a model fails on Models, each with its name and what it does. Old links (#general) still open their page.

## 0.1.236 (2026-12-17)

- **/rewind in a long session is quick again** (0.1.235 made it read the whole log first): from the pick to a working
  input 14 s before on a real session of 604 MB (91 MB of screen lines, 127 MB of old conversations, 410 MB of branches),
  now 0.2 s (a session of 142,000 screen lines: 0.5 s, now 0.2 s). What was slow: the whole log was read, the branch
  kept for /tree was a full copy of everything (log and old conversations read and cloned), every earlier branch was
  read to compare with it, and the old conversations were all read for the cut.
  - The message list comes from the messages' marks, as before; the cut reads only the log part it ends in. The parts
    before stay unread and keep the parts they were saved as.
  - The branch shares the log and the old conversations with the session, not a copy: its log is kept as references to
    the same parts. A new branch is added beside branches not read yet (/tree reads them); the save writes the new branch
    only, no untouched part.
  - Old conversations (for /rewind past a compaction) are read one at a time, when their fields are asked for.
  - Restoring a snapshot no longer scans the folder a second time after the checkout.

## 0.1.235 (2026-12-17)

- **Resuming a long session no longer waits for the whole conversation.** The screen is up at once ("Opening the
  session…") and the input answers about 100 ms after it: a real session of 91 MB of screen lines, 127 MB of compacted
  conversations and 410 MB of branches took 18.5 s to its first screen and now 0.3 s to a typed key (142,000 screen
  lines: 1.0 s before, 0.3 s now). What was slow: the session was read and parsed 4 times (checking the id, its folder,
  the id again, then for real), all of it parts included (the screen's log, every compaction's old conversation, every
  branch), every line of it wrapped for the screen, every message counted for the status bar, and every frame went over
  all the rows again.
  - The session file is read once. The older parts of the screen's log (they were already saved in parts of 2000 lines) are
    read when the screen gets to them (PgUp, the wheel, Alt+Shift+Up, Alt+, Alt+.), the next one beside the work; the
    snapshots kept for /rewind and the branches kept for /tree when one of them is asked for. A save writes none of them
    again, and sweeps nothing while the branches are unread.
  - Only the end of the conversation is wrapped and drawn; an unread part is one blank row a line, so the scroll keeps its
    place. A frame wraps again only from the first line that changed on (a key typed in 100,000 lines costs what it does in
    10), copying and Alt+H work as before.
  - The status bar's `ctx` for a resumed conversation is counted in the background, a few milliseconds at a time.
  - /resume, `--continue` and "Continue the last session?" list sessions from a small `meta.json` beside them (title, time,
    messages; each entry checked against the file's size and time) instead of reading every session in the folder. They
    also opened the session as listed, with its parts still unread: a session of more than 2000 screen lines crashed
    `--continue`. They now read it first.

## 0.1.234 (2026-12-17)

- **The model declines to give out provider API keys** in the interactive CLI, even when asked: one line in its
  rules (the keys were already hidden from everything it reads). Headless runs are unchanged.

## 0.1.233 (2026-12-17)

- **Headless is a tool layer** (`heart -p`, `--acp`): one switch on the session, `s.workflow` (true in the full screen,
  false for a program driving HeartCode unless it passes the new `--workflow` flag). Off by default there: plan first,
  every "not done" nudge, the reviewer, the type check and language-server errors after an edit, the UI look and dev
  server, stuck notes and handover (model fallback on errors stays), the `council`, `brief`, `guide` and `memory` tools,
  `more_tools` trimming, the project map, conventions, check commands, install and cutoff rules, the guides (working
  example rule), docs lookup, memory notes, research saving, wrap-up, how-to skills, corrections, lessons, read-ahead.
  On: the tools themselves (also `browser` and `handoff`, now with `--system-prompt` too), model fallback and rotation,
  compaction, cache marks, tool-call repair, the kill guard, secrets, permissions, guided mode, cut-off continuation.
- **Identity**: the model is never told "You are HeartCode" in a headless run. Without `--system-prompt`: a neutral base
  ("You work through HeartCode, a tool layer…") then the caller's `--append-system-prompt`. With `--system-prompt`: the
  caller's text, then one line that its tools come through HeartCode. `--workflow` gives HeartCode's own prompt back.
  Guided mode (no tool calls) says the same.
- Stream: the `retry` event names the model (`provider/model`). Nothing else changed.
- SKILL.md: headless as a tool layer, the identity lines, a table of what `--workflow` adds, the stream additions.
- Tests: the prompt never says "You are HeartCode" and has the tool-layer line; `--system-prompt` starts with the caller's
  text plus the one line; an edit-and-done run sends no review, nudge or wrap-up request (with `--workflow` they happen);
  the stream's old fields plus `provider/model`. Tests that relied on extras in headless now pass `--workflow`.

## 0.1.232 (2026-12-17)

- **SKILL.md brought up to date** (for other programs and AI agents that run `heart -p`): what changed since 0.1.130, each
  statement checked against the code: failures only order models (no 12-hour skip), the image test's hour, compaction
  and its `compact` event, permission switches (`--allow`, `--ask`, `set_permission_switches`), normal vs orchestrator
  mode, the `job_*` events, `files_changed`, the model's tools, HeartCode's own checks, and a "What a caller can't do" section.
- **Who did what in the stream**: the `init` line says the `mode` (`normal` or `orchestrator`). Every `assistant` and
  tool-result line, and the `status`, `stuck`, `compact`, `model_switch`, `helper`, `review` and `job_*` events, carry
  the `role` of the model they are from (`main`, `orchestrator`, `helper`, `worker`, `reviewer`). Every other request to
  a model (review, council, handoff, plan comparison, compaction summaries, wrap-up, lessons, corrections, the watch on a
  worker) is a `side_request` event with its `model`, `role` (`reviewer`, `council`, `handoff`, `judge`, `chore:<purpose>`),
  `ok`, `ms` and tokens. `job_step` names the model as `provider/model`. The job the orchestrator does itself says
  `role: "orchestrator"`.
- **Fix**: HeartCode's own type check after an edit and the dev server it starts to look at a UI change ran whatever the
  permission said. Headless they now run only where other commands are allowed (`--ask shell` declines them), and the
  type check is off with `--system-prompt`.
- Fix: the init line's `tools` no longer lists `ask_user` (not offered headless); `--save` with `-p` says "saved to"
  on stderr, not stdout (stdout is the answer only).
- Tests: who-did-what in both modes (init mode, roles, `side_request`, `modelUsage` covers every model the fake saw),
  and the type check under `--ask shell`.

## 0.1.231 (2026-12-17)

- **No excuses: a failed test, a bad record or a rate limit never takes a model out**: they only put it later in
  the order. The orchestrator's workers, the council, chores and the rotation (also after a failed request) use
  such a model when it is the only one or the better ones failed too. The 12-hour window of a failed test is gone
  (the settings page shows the result as information only).
- **A real success clears a failed test** at once: the model counts as working again.
- **The orchestrator never stops for lack of workers**: when none can take a job, or all failed it, it does the job
  itself with its own tools (the card says "done by the orchestrator").
- Prompt: never stop to ask the user to change settings, restart HeartCode or pick models; only a decision that is
  really theirs is asked.

## 0.1.230 (2026-12-17)

- **Fix: scrolling no longer types `[<32;30;41M` or `[200~` into the input**: a key sequence cut anywhere between
  reads (even just its ESC) waits for the rest; a mouse report or paste mark that lost its ESC is put right, and a
  mouse report that never completes is dropped.

## 0.1.229 (2026-12-17)

- **A request refused as too long no longer fails the task**: HeartCode compacts the conversation for the limit the
  provider names (or the model's window) and sends it again ("Conversation too long for <model>: compacted,
  retrying"; headless: a `compact` event). Still too long: compacted harder, then trimmed without a model (old
  tool output, old turns).
- **A conversation too big for one summary request is summarized in parts**: cut at whole turns, the parts
  summarized at the same time on your cheaper models, the part summaries merged (in rounds when they're still too
  big). A part that fails goes to the next model, is split smaller, or is stood in for by the user's lines: compacting
  never fails the task. The latest turns stay word for word when they fit.

## 0.1.228 (2026-12-17)

- **Fixed: a `pkill` or `killall` the model ran could close your terminal.** HeartCode's guard scripts (which
  keep HeartCode and the programs it runs in out of a kill) reused one shell variable in two loops; the guard's
  check overwrote the target with the last protected process (your terminal app), and that got the signal.
- **HeartCode is never stopped by a command it runs**: a command that would stop HeartCode, a language or MCP
  server it relies on, another HeartCode or the shell and terminal above them (`pkill node`, `killall node`,
  `lsof -ti:PORT | xargs kill`, which lists a port's clients too, `kill 0`, `kill $PPID`, `fuser -k`,
  taskkill, Stop-Process) isn't run, and the model is told the safe way (`lsof -ti:PORT -sTCP:LISTEN`, the
  exact PID). A SIGTERM from a command's script while it runs is ignored once (twice in 5 seconds is meant).
- Tests never send a real signal from a model's command (HEART_KILL_BIN: a recorder), and the kill tests can
  only reach their own processes.

## 0.1.227 (2026-12-17)

- **Tests never call a real model**: a scripted fake AI server (`test/fake.mjs`, OpenAI-compatible: streaming with
  thinking, tool calls, usage with cached tokens, errors of every kind, a hang, a cut stream, per-model scripts)
  answers every model test, and records what HeartCode sent, so the tests check prompts, tools and system prompt
  parts directly. The free providers are only a saved list now (`test/free_apis.txt`). The test files run at the
  same time, each in its own sandbox: the whole suite takes about a minute (it took about an hour). New tests: the
  error paths (429/5xx/401/402/403/404, unsupported parameters learned as quirks, a context limit, a hang, a reset,
  cut and malformed streams, empty replies, chains of failing models, errors in helpers), the TUI during errors,
  and "I can't" (sent back once; asked before installing; No means nothing ran).
- Two test-only settings: `HEART_RETRY_SCALE` (the waits between retries times this) and `HEART_REPLY_START` /
  `HEART_REPLY_IDLE` (the give-up and stalled times in seconds, fractions allowed).

## 0.1.226 (2026-12-17)

- **"I can't" is not an answer**: for a job there's no tool for (a desktop app, video, OCR, a file conversion),
  the model searches how it's done on this OS, picks the tool by the install rules (uv, brew, winget…) and asks
  you before installing it (what, the command, any permission like Accessibility). An answer that says it can't,
  with no web search this message, is sent back once to look first. Headless: installs if commands are allowed,
  else says what's needed. What it figured out can become a skill.

## 0.1.225 (2026-12-17)

- **Alt+H on a resumed session**: the thinking of a resumed session (`--continue`, `--resume`, `/resume`) collapses too (the marks are saved with the conversation); sessions saved before 0.1.224 have none.

## 0.1.224 (2026-12-17)

- **Alt+H shows or hides all the thinking**: one key collapses every thinking block, past and future, to one line (`✻ thinking (12 lines hidden · Alt+H)`) and shows them all again at once; the choice is saved (settings page, General: "Show the model's thinking"). Inline (not full screen) a hidden block is not printed any more, one line says so.

## 0.1.223 (2026-12-17)

- **Fixes**: the project map is there for the first message (a headless run or the first message of a session): the map build starts with the session, and the first request waits for it at most 0.6 s (it takes 100-250 ms; nothing waits when it is ready). And "your answer names files that aren't in the project" is said once a message: an answer like "I could not create made.txt" named the file again and again, so a declined command sent the model round 30 times.

## 0.1.222 (2026-12-16)

- **/council, and a model that marks itself unsure asks the council (46)**: `/council <question>` sends the question, with the conversation so far, to your best-ranked models at once (the two best of your other models, then the one in use; one that failed its test or most of its work, or is down, is left out; at most 2 tries each, so a model that is down isn't waited for). The requests go out in parallel, then the first that answered compares them in a few lines (where they agree, where they differ, which is likeliest right, what is uncertain), and the answers follow, under a `council` bar. Nothing goes into the conversation. The same is a `council` tool for the model: when it marks itself unsure about something that matters and can't settle it by looking (a real decision, a bug it can't explain, a claim it can't check) it calls it with the question, and gets the comparison and the answers back; the step shows who answered. The tool is there only for the main agent when you have other models (not in a helper, not when a single model is pinned), so it costs nothing otherwise. Logged as `[council]`; the requests are in the requests log with the purpose `council`.

## 0.1.221 (2026-12-16)

- **A task that took figuring out is saved as a skill (45)**: after the answer, when a task got done but needed real figuring out (it got stuck on a step and got out, was handed to another model, or fixed a failing command twice or more), a cheap model of your list (the chore model of 36) is asked whether there is a reusable how-to in it. If so it writes a skill: the steps that worked, in order, and the traps; HeartCode saves it as `.heartcode/skills/<name>.md` (this project) or `~/.heart/skills/<name>.md` (a tool or way of working anywhere), `use: both` (you type `/<name>`, or the model loads it when a task matches), and tells you in the conversation: `skill  saved /name (this project): when to use it`. The model may answer NONE (a one-off, or covered by a skill you have); a skill with that name is never overwritten, and the file says it can be edited or deleted. It runs in the wrap-up beside what you do next, so the answer comes at the same time as before; a task that went smoothly or failed asks for nothing. Logged as `[skillsave]`.

## 0.1.220 (2026-12-16)

- **Your design theme goes with UI tasks (33)**: put your theme (a CSS file, like a tweakcn theme: `:root`, `.dark`, `@theme inline`) in `~/.heart/design-theme.css` for every project, or `.heartcode/design-theme.css` in one (it wins), or edit the global one on the settings page (Files). When a message is about a UI (a page, screen, component, layout, button, form, Tailwind, React, Flutter, design, styling…), the theme is added to it, once a conversation (again when the file changes), with the rule to build with its variables: its colors, fonts, radius and shadows. Any other message gets nothing, and nothing is sent without a file. Not in helpers. Added time: a regex test per message (microseconds) and, for a UI message, reading the file once a conversation (about 0.1 ms); nothing waits on a request.

## 0.1.219 (2026-12-16)

- **A brief before building something new (32)**: when you ask for something new (an app, a site, a feature of some size) and don't say to just build it, the model calls the new `brief` tool with a short brief (what it is, what it does, how it looks or is used, the stack, what is left out). You see it in a picker: **Build it** (Enter) or **Change it** (type what to change; the model rewrites the brief and asks again). Esc, or no answer in 30 seconds, goes on as written. It is a tool call, so it adds no time before the first request, and nothing is sent when the task isn't something new. The tool exists only in a person's session: not headless (`-p`), not in a helper, not with `--system-prompt`; in headless mode the model decides as before. The orchestrator shows the brief before it starts its jobs. The first file change without a plan also reminds a model that forgot it. Logged as `[brief]`.

## 0.1.218 (2026-12-16)

- **Files are read ahead while the model thinks (35)**: when a message starts, beside the request (queued after it is on its way, never awaited), HeartCode picks the files it most likely needs: the files changed so far in the chat, and the files whose path words (3 points each) or declared names from the project map (2 points each) match the words of your request, 10 at most, up to 256 KB each. They are read (list, stat and read, with promises) into the session's file cache, the one the snapshot after a command uses too. `read_file` takes the text from there when the file is unchanged (same modified time and size), else from the disk as before. Measured on this repo: the call costs 2.6 ms on the event loop, the background work 25 ms for 9 files, and `read_file` of an 8 KB file takes 0.1 ms from the disk and 0.1 ms from the cache: on a local disk the gain is small (the operating system's cache already holds a file just read); it shows where reads are slow (a network drive, an antivirus scan on Windows) and in the snapshot after a command. Logged as `[ahead] N files read ahead`.

## 0.1.217 (2026-12-16)

- **Chores go to a cheap, fast model (36)**: the summary when the conversation is compacted (and a branch's summary), the lesson after a fixed mistake, the notes written after a task, tidying the memory, saving a correction (31) and learning the conventions (24) are sent to the cheapest, then fastest, of your other models, not the one doing your work. It must have room for the request (for a summary: the conversation to be summarized), call tools when the chore needs them, and not have failed its test or most of its work. It tries up to three in turn, then this model; one that fails is left out for the rest of the session, and a chore that fails everywhere is logged and skipped, never stopping your work. (The findings the working model writes down before a compaction stay on it: they come from its own reasoning. Session titles, commit messages and search queries don't use a model in HeartCode today, so there was nothing to move.) Added time per message: none; the compaction is shorter to wait for when the cheap model is the faster one. Real run: with the first candidate down, the compaction summary was written by the next one.
- **Fixed: no lesson was ever saved after a fixed mistake**: since 0.1.72 a line that splits the model's two-line reply was missing, so every lesson ended in a swallowed error and nothing was written to memory. It is back, with a test.

## 0.1.216 (2026-12-16)

- **The project's conventions are learned, and you can edit them (24)**: a few seconds after a session's first message, in the background, a cheap model reads a sample of the project (the manifest and config files, up to 10 source files from different folders, a test or two; their first lines) and writes `.heartcode/conventions.md`: naming, errors, tests, layout, libraries, style (under 35 lines). A line says so (`conventions  wrote .heartcode/conventions.md from 41 code files; edit it freely`). From the next session on it is in the system prompt ("follow them in new code") and is read once per session. First sessions never wait for it, and a project with fewer than 5 code files, a program's run (`-p`), a helper or a folder in `--temp` learns nothing. The file is yours: its first line holds the number of code files and a fingerprint of what HeartCode wrote. Unedited, it is written again when the project changed a lot (30% or 10 files more or fewer); edited, it is never overwritten: the fresh version goes to `conventions.new.md` beside it, with a line saying so; with that first line removed it is your own file and left alone. The chore model: the cheapest, then fastest, of your other models in turn (up to 3, skipping ones that failed their test or most of their work), then this one, so one that is down does not stop it. Added time per message: none (the text is read once; the system prompt build stays 0.2 ms).

## 0.1.215 (2026-12-16)

- **Each model's strengths, from its real results (28)**: the track record (`records.json`) now keeps each model's results per kind of job the orchestrator gives (code, bugfix, ui, review, research, shell, data, writing, other), next to the category it kept before. When the orchestrator picks a model for a job, inside the level it is picking from, the models that have proven themselves at that kind (3 or more recent results, 60% or better) come first, best first; then the ones with no or little record, in the order of the rankings; then the ones that do badly at it (under 30%). Your own results come before the rankings, as the plan says, and the rankings still decide everything else. The settings page shows it on Your models: a small `★ ui` tag next to a model that is strong at a kind (3 or more results at 80% or better), and its hover text lists every kind with its percentage and number of results ("Strengths from its results: ui 100% (4) · code 97% (3)"). Merged with the other records on import. Added time: under 1 ms for a job's pick.

## 0.1.214 (2026-12-16)

- **Your corrections become memory (31)**: when you write a message after an answer and it holds a correction or a rule for working with you ("no, we use pnpm here", "always run the linter", "don't use tabs"), it is saved as a project memory (or a global one when it isn't about this project), and a line says so: `memory  saved: Use pnpm, not npm, in this project. (this project)`. Which messages are corrections is decided by a cheap model (the cheapest, then fastest, of your other models; this one if none), asked beside the work: it starts with your message and is never waited for (a headless run waits for it at the end, with the wrap-up). Only a message with a word like no, not, don't, never, always, instead, wrong, should, actually is asked about at all (so most messages cost no request). A request, a question or a one-off fix of the last answer is not saved; the same rule isn't saved twice. Added time: none per message; one small request in the background.
- **A cheap model for chores (36, first part)**: the lesson after a fixed mistake, the memory notes after a task, tidying the memory, the summary of a branch, and the summary when the conversation is compacted now go to the cheapest, then fastest, of your other models that has room for them (free ones first; for the summary it must hold the conversation to be summarized), instead of the model doing the work. This model does it when none fits or the other can't be reached.

## 0.1.213 (2026-12-16)

- **Fewer tools for small models (30)**: a model whose level in the rankings is "small" for agentic work (the same levels the orchestrator uses; a model the rankings don't know is placed by its name) is sent the core tools only (read, search, list files, edit, write, run command, todo, ask) and a `more_tools` tool whose description lists the others in one line each; calling it with names (`["browser"]`) turns them on for the rest of the session. A bigger model gets everything as before. The level is asked once per model. Measured: the tool list is 6,300 characters instead of 10,900 (about 1,100 tokens saved on every request, more with MCP servers or skills). Added time: under 0.1 ms per step.

## 0.1.212 (2026-12-16)

- **Stuck is noticed: a note, a new approach, then the next model (29)**: the same error 3 times (paths and numbers ignored), the same lines of a file edited back and forth (an edit puts back text an earlier edit took out, 3 times), or 8 calls in a row that found nothing new (an answer already had, or a failure). The first sign adds a note to the tool result: write "Tried:" and "Know:" and change the approach completely. The next sign after it hands over to the next model in your list (the existing handover), with the model's own note in the message the next model gets (else a line of what was seen). The old limits (5 identical calls, 8 failed commands, 10 repeats) hand over as before. Added time: under 0.1 ms per tool result.

## 0.1.211 (2026-12-16)

- **The app is run and looked at after a UI change (22)**: when a UI file (`.jsx .tsx .vue .svelte .astro .html .css .scss`) is edited in a project whose package.json has a `dev`, `start` or `serve` script (run with the project's own package manager) and a Chrome, Chromium or Edge is found, the dev server starts right then, in the background (its own job, stopped when the message ends; the address it prints is used, no fixed port). Before "done", the browser tool opens the changed page (a route the request names, like `/shop`, else the root), reads the console, takes a screenshot, and a model that can see compares it with the request: your other models that can, the cheapest and fastest first, then this one. Only a problem goes back to the model (console errors, or what the screen shows wrong), once a message; a match says nothing. Not run without a dev script, without a browser or in plan mode. Added time: none until "done"; then about 3 s (the browser's start) plus one small vision request.
- **A smoke test of the real flow after building a feature (34)**: a message that made new code files (a new function, or two files) and touched no test is asked once to add one end-to-end test of how the user will really use it, and keep it in the project: a command line run with real input and its output checked, or for a page a click-through (done once now with the browser tool, then kept as a test or script). Not for bug fixes; not when the tests nudge (27) already fired. Added time: none.

## 0.1.210 (2026-12-16)

- **The reviewer starts early, and only for real changes (20)**: a change under about 20 lines (added plus removed) is no longer sent to another model; its own checks do. A bigger one is reviewed by one of your other models, picked as: the ones ticked for Code & logic first, then a different family than the model that wrote the change (the name before its first `-`), then the cheapest, then the fastest, never one without tool calls; this model last if no other works. The review now starts while the model writes its final answer (its first words show that its changes are in), so it runs beside it instead of after it; if nothing changed since, its verdict is used and no second request is made. Findings still go back once. Added time per message: none (the early request runs beside the model; a model that goes on with more calls instead leaves it unused).
- **A plan with acceptance criteria (19)**: the todo tool takes a `criteria` line per step ("how I'll know it's met"). A plan of 4 or more steps with criteria, and files changed: before "done" the model gets the list once and answers each criterion with met (and the proof) or not met, then does what is missing. Smaller plans and plans without criteria: nothing is asked. Added time: none.

## 0.1.209 (2026-12-16)

- **The model checks its own work (Batch C, part 1)**, each only when its condition is met:
  - **Type errors after an edit (23)**: the project's own checker runs on the file just edited, found from its files: `tsc` with the project's tsconfig (incremental, its build info in the temp folder), `cargo check`, `go vet`, `pyright` or `mypy` when installed. Only the errors in the files edited this message come back, in the edit's result next to the parse check. Not waited for more than 1.5 s: a slower check comes with the next tool result, or before "done". Skipped when a language server already answered for that file. Measured: go vet 2.9 s cold, tsc 2.2 s the first time and 0.6 s after (incremental); nothing is added to an edit unless a checker is found.
  - **A helper like it exists (25)**: a new top-level function whose name is close to one in another file (the same words, from the project map: `parseUserDates` and `parseUserDate`) gets a note in the edit's result. 1 ms.
  - **A cleanup check before "done" (26)**: debug prints, commented-out code, a TODO or unused import the model added, and lock files or build output changed without the request naming them. Sent back once, only when something was found; 2 ms.
  - **Tests for new code (27)**: in a project that has tests, a new function or a bug fix with no test file touched: asked once (it may say why none is needed).
  - **Reproduce first (21)**: for a message that looks like a bug fix, the first edit before anything was run gets a note to run the failing command or test first (the code guide says it too). Once a message.
  Added time per message: none; per edit: 7 ms for a big file's new-function scan, up to 1.5 s only when a type checker exists and is slow.

## 0.1.208 (2026-12-16)

- **Faster per message, nothing waits on git or the project map any more**: the system prompt's build took 150-630 ms
  the first time and 33-57 ms for every message after that. The cost was git (the root folder list, the project
  map's file list, the file lists before and after a message) and reading every file for the map. Now: the project map
  is built beside the work (git runs in the background) and the last one is used, so a message never waits for it (a
  first message that comes before the map is ready goes without it); the root list is kept while the folder and its
  .gitignore are unchanged; the system prompt's parts are built 100 ms after the start, while you are still typing;
  the files summary's "before" list and the /rewind snapshot are taken beside the first request (a tool call waits
  for the snapshot, nothing changes before it); `@`-files are looked up only when the message looks like it names a
  file; Hex's "can it transcribe" question no longer blocks the first screen. Per message after the first: 34 ms -> 0.1
  ms; startup 380 -> 260-310 ms; HeartCode's own part of a headless run 400-1500 -> 250-270 ms. The speed test's
  limits are tightened to match.

## 0.1.207 (2026-12-16)

- **A browser tool, no packages**: `browser` drives a real headless Chrome, Chromium or Edge over the DevTools
  protocol (Node's own WebSocket, Node 22+), the code a page check already used, now kept open between calls.
  Actions: open (a web address, localhost, or a file in the project, served from the project folder), click (by
  its text or a selector), type (into a selector or the focused field, submit presses Enter), read (the page's
  text), screenshot (saved; shown to a model that sees images, else described through your models that can, or
  the handoff tool), console (errors the page logged, exceptions, failed requests), wait (for text or a
  selector), close. Port 0, its own temp profile (deleted), killed by its PID when the task ends, after 5
  minutes unused, or when HeartCode exits; never port 9333 and never your own browser. No Chrome found: the tool
  says so and how to install one. Hidden in plan mode. Added time: none unless used (opening takes about 2 s);
  the tool's description adds about 200 tokens to each request's tool list.

## 0.1.206 (2026-12-16)

- **Installing the tool a task needs**: the system prompt now has a short rule (about 170 tokens) for when a
  command or tool is missing: check it isn't there, install it with the safe installer for this machine, say so,
  carry on. It names the installers found on this machine's PATH (looked for once per run, about 3 ms), and says:
  Python with uv (`uv add`, `uv pip install` in a venv, `uv tool install`), never a bare pip into the system
  Python; Node with the project's own manager (from its lock file: pnpm, yarn, bun or npm); macOS brew; Linux the
  distro's manager or a user-level install; Windows winget or scoop; look the exact command up; note each install
  in memory so it isn't repeated. It runs under the existing "run any command" permission. The model picks the
  tool; nothing is installed by HeartCode itself. Added time: none per message beyond building those lines
  (the later prompt build stays about the same).

## 0.1.205 (2026-12-16)

- **A step this model can't do goes to one of your models that can**: the image-description handover now covers
  every ability, from models.dev: seeing images, hearing audio, making images, thinking hard (a reasoning
  model), and reading far more text than the model's window (a 1.5x bigger one). A new `handoff` tool is there
  only when the answering model lacks an ability and one of your other models has it; the step goes to the
  best-ranked of those (the next one when it fails), its answer comes back as the result, and the conversation
  shows who did it ("reasoning: model thought it through"). Images the user attaches for a model that can't see
  use the same path. Made images are saved to a new file in the project. models.dev's audio and image-output
  data are read now (the list is fetched again once). Added time: none per message (the tool list check is
  under 0.1 ms for a team of 20; nothing runs unless the tool is called).

## 0.1.204 (2026-12-16)

- **Speed baseline** (`npm test -- --only speed`, test/4-speed.test.mjs): times HeartCode's own work on this repo,
  prints it, and fails only on a clear regression (limits 4 to 100 times today's numbers). Measured: the system
  prompt (all parts, repo map included) 400 ms the first time in a session and 52 ms a later build; the checks
  after an edit 0.2 ms (docs import scan) and 90 ms (parse check, mostly starting node); startup until the
  header is drawn 550 ms; a headless "Reply with just OK": about 600 ms of HeartCode's own time (process start,
  config, prompt, exit) next to the model's own (read from the request log). Tests only, nothing changes for
  a user.

## 0.1.203 (2026-12-16)

- **Try it before writing it**: the code guide says that a call it isn't sure about is tried first in a scratch
  file in a temp folder outside the project (run there, the folder deleted afterwards), then written into the
  project. A prompt rule on run_command and the shell it already has, so nothing new runs. Added time: none
  (about 40 tokens, once per conversation).

## 0.1.202 (2026-12-16)

- **Find a working example first**: the code guide (sent with the first plan or change) says that for a library
  or API new to this project, real working usage comes before writing: the package's own examples or tests, the
  docs' sample, or real code on GitHub. The docs note of a new package (0.1.200) also points to where its
  examples are. Added time: none (about 55 tokens, once per conversation).

## 0.1.201 (2026-12-16)

- **The same error twice: search its exact message**: when a failed command prints the same error again (same
  message, ignoring paths, line numbers and counts), its result says to web_search that exact message in quotes
  and read the top issues and answers before another fix. Once per error. Added time: under 0.1 ms per failed
  command (one line read and cleaned); a search happens only when stuck.

## 0.1.200 (2026-12-16)

- **Docs for the exact installed version, found by itself**: the first time code uses a package that's new to
  the project (an import in a file it wrote or changed: npm, Python, Go or Rust), HeartCode reads the version the
  project has (node_modules, the lock file or the manifest: package.json, uv.lock, poetry.lock,
  requirements.txt, go.mod, Cargo.lock), then the package's own README, types, CHANGELOG and examples, and when
  they aren't there, the registry (npm, PyPI, crates.io) and its GitHub changelog. A short summary, the changes
  since the model's training cutoff first, is saved in research per project and version (looked up once), and
  comes with a later tool result, with a pointer to a working example to find before writing more. It runs in
  the background: nothing waits for it. Added time: about 1 ms per edit in the edit itself (reading the file,
  finding its imports) and 4 ms per new package to find its version; the lookup itself runs beside the model:
  6 ms from node_modules, 0.4 to 1.9 s through the registry.

## 0.1.199 (2026-12-16)

- **The model is told what it doesn't know**: the system prompt says when its training data ends (models.dev's
  date for that model; left out for a model it doesn't list) next to today's date, with the rule that what may
  have changed since (APIs, versions, flags, model names, prices) is looked up, never recalled. Added time:
  under 1 ms (one memoized lookup when the prompt is built; about 60 tokens).

## 0.1.198 (2026-12-16)

- **A big paste goes to the model whole**: it still shows as one "[Pasted 985 lines]" label in the box and
  the conversation, but the message carries the text itself; the model no longer has to read a file first.
  Only a paste too big for a message (over 200,000 characters) is still saved to a file.

## 0.1.197 (2026-12-16)

- **Permission switches on top of the levels**: edit project files, read-only commands, other commands, web fetch
  and search, MCP tools, and writing outside the project each ask or allow on their own. The levels (everything,
  edits only, ask first) are presets of them, exactly today's behavior, so nothing changes until a switch is
  flipped; plan mode still blocks edits and commands whatever a switch says. Set them in `/permissions` (a
  level, or Switches…: Space ticks the ones to ask about, then in this project, everywhere, or this session
  only), on the settings page (General, under Permissions), or per run: `--allow edit,web --ask shell`
  (stream-json: a `set_permission_switches` control request). Writing outside the project stays refused unless
  its switch says ask or allow.

## 0.1.196 (2026-12-16)

- **/context shows where the tokens go, and the prompts are shorter**: the system prompt by section (system rules,
  instructions, project map, how to call, check commands, skills, team), each tool's definition, and the
  conversation, as compact bars. Then trimmed with it, no rule's meaning removed: long tool descriptions (todo,
  ask_user, lsp, run_command, memory, guide, web_fetch, changes…), the guide list, the orchestrator and helper texts.
  Measured (estimated tokens, the main agent): system prompt 642 → 627 (orchestrator mode 930 → 894), tool
  definitions 4328 → 4127.

## 0.1.195 (2026-12-16)

- **A batch tool for models that take one tool call per reply**: only offered when the model's provider has
  refused parallel calls (the noParallel quirk). `batch` takes `{calls: [{tool, args}]}`, holds only the read-only
  tools (read_file, list_files, search, changes, find_command, web_search, web_fetch), runs them at the same
  time, and returns each result under its number. Each call goes through the same path as any (hooks, hidden
  keys, mended names and arguments). One step on screen, with its lookups listed.

## 0.1.194 (2026-12-16)

- **/rewind puts back everything, shell commands included**: before each message the project is snapshotted
  into a shadow git repo of its own (`~/.heart/snapshots/<project>`, git's `--git-dir` and `--work-tree`: the
  project's own .git gets no commit, stash or index change). The project's .gitignore and .git/info/exclude are
  respected; node_modules, .git, dist, build and HeartCode's folder are always left out. "Restore code" puts every
  file back as it was: files made since are deleted, deleted ones come back. /rewind's list shows what each
  message did (changed, created, deleted, how many by shell). The snapshots stay while the session does. No
  git on the machine: /rewind works as before. About 0.45 s the first time on HeartCode's own folder, 0.13 s after.

## 0.1.193 (2026-12-16)

- **A files summary under each answer**: the files the message changed, created and deleted, with their line
  counts (`changed a.js +3 −1 · b.js +12 −4`), under a thin rule, in the theme's colors; nothing when no file
  changed. It covers the tool edits and what shell commands did (found by comparing the project's files from
  before the message with after). Not sent to the model. Headless: a `files_changed` event in stream-json with
  `{path, status, added, removed}` for each file.

## 0.1.192 (2026-12-16)

- **Checks before "done"**: the project's check commands (test, build, lint and type-check scripts, Makefile
  test/check/build, cargo, go, pytest), found on disk, are listed in the system prompt. A model that changed
  files and finishes without running any of them (or anything test-like) is sent back once: run it, or say in one
  line why it isn't needed.

## 0.1.191 (2026-12-16)

- **Broken tool calls are mended, and a model that gets a tool wrong is shown how**: arguments in markdown fences,
  with trailing commas, single quotes or raw line breaks, or as JSON inside a string; a tool name in the wrong
  case, with `-` for `_` or a namespace (`functions.read_file`); argument names close to the schema's (`cmd` for
  `command`, `filePath` for `file_path`) when exactly one fits. What can't be mended is said exactly (the JSON
  error, the missing argument), with one correct example call made from the tool's schema. The model's record
  (records.json) keeps which tools it got wrong; its later sessions get a short "how to call" example for those
  tools only, fixed for the session so the provider's prompt cache stays warm.

## 0.1.190 (2026-12-16)

- **Smaller command output for the model**: what a command prints is cleaned before the model reads it: a
  progress line (`\r`) only as it ended, runs of the same line (digits aside) as one with (×N), no blank lines.
  Error lines are never dropped (only joined with an exactly equal one). A long output keeps its start, the error
  lines of what's left out, and its end, with the file that has all of it.

## 0.1.189 (2026-12-16)

- **A map of the project in the system prompt**: its code files, the most used first, each with the names it
  declares (exported ones first), within about an eighth of the model's context (1k to 4k tokens). The model
  goes straight to the right file instead of searching first. No parser or package: line patterns, kept per file
  by its modification time (about 20 ms a message on HeartCode itself).

## 0.1.188 (2026-12-16)

- **An edit that breaks a file is said at once**: after each write or edit, a quick parse check with what's on
  the machine (Node for JS and JSON, python3, bash, ruby, php, gofmt); a file that no longer parses has its error
  in the edit's result, to be fixed before anything else (a language server, when one runs, already says it).

## 0.1.187 (2026-12-16)

- **Read a file by what's in it**: read_file takes symbol (just that function, class or method: its lines,
  found by name) or outline: true (what the file declares, with line numbers), for JS/TS, Python, Go, Rust,
  Java/Kotlin/C#/Swift, Ruby, PHP and C/C++ (line patterns, no parser). A big file read whole comes with its
  outline, so the model goes on by name instead of 400 lines at a time.

## 0.1.186 (2026-12-16)

- **Prompt caching asked of every provider**: each request marks where the part that stays the same ends
  (the system prompt) and its latest message. Providers that cache by themselves ignore it; those that cache
  only when asked (Anthropic's models, Gemini's explicit cache, through OpenRouter or a proxy) read the rest
  from their cache, at about a tenth of the price. One that refuses the marks gets the request without them
  (and is remembered). Tried on the free providers and 14 of yours: all took them but Mistral (learned).
- **Cache hit in the status bar**: "cache 82%", what the provider read from its cache last time (when it says).
- **Old tool output goes sooner**: a long result the model has moved on from (10 of its turns since) is cut to
  a note, a few at a time (so the cache keeps a stable start); before, only once there were more than 8.

## 0.1.185 (2026-12-16)

- **The workers' thinking is shown** again in the conversation, as it comes (and kept in Alt+O too).
- **No "✻ thinking" over nothing**: a server that sends blank thinking (some local ones) no longer leaves an
  empty thinking line before the answer.

## 0.1.184 (2026-12-16)

- **A job runs on the model its card names**: with one orchestrator model picked, the job went to the
  orchestrator's own model while the card named another (the workers weren't among the ones it looked in).
- **A step stays on one row**: a long command is cut with … so its result and the model's name stay beside it
  (the whole command is in Alt+O).
- **The job's live line turns** with the spinner, and says "thinking" once its step is done, instead of the
  finished command as if it still ran.

## 0.1.183 (2026-12-16)

- **Quitting a long session is instant**: the whole conversation was written into the terminal on the way out
  (tens of thousands of lines: it kept scrolling for a while). Its last 300 lines are left there, with one line
  saying how many came before and how to get back to them (heart --resume N).

## 0.1.182 (2026-12-16)

- **Clearer colors**: what's at work (the spinner, a step running, a job at work) is amber, no longer the
  brand's pink, and a running step's name is no longer drawn in the error color (it looked failed); failed is a
  clearer red, apart from the pink; the pink is yours (♥, your messages, the cursor); jobs are violet; thinking a
  softer grey. Each color can be your own on the settings page (General → Terminal colors: a picker each, ↺ back
  to the theme's), and HeartCode takes it at once.
- **The status bar keeps the context**: when its line doesn't fit, it becomes two (the model, its context and
  speed; then the mode, jobs, permissions…) before anything is dropped; never more than two rows below the input.
  The context shows before the first message too (from models.dev when the model has no profile yet).
- **Models with their provider**: "local/qwen4-35b-a3b…nvfp4" in the status bar, the job cards, the live lines
  and the jobs dialog (a long name cut in the middle).

## 0.1.181 (2026-12-16)

- **You see who's doing what** (orchestrator mode):
  - a card per job in the conversation: "▸ Job #2 · code · medium — glm-5.3-flash", why that model ("best
    for coding at medium (73), free"), its steps, "↻ qwen takes over · glm hit its rate limit", the watch's
    notes, its answer, and "✓ Job #2 done by qwen · 1:12 · 14 steps · 18k tok · $0.0012 · changed a, b"
    (or ✗ stopped, with what each model ran into);
  - two models at once: one card, a line for each, then which one was kept and why;
  - "Jobs at work" above the input: a live line per running job (its model, what it's doing, time, steps,
    tokens, cost);
  - Alt+O or /jobs: every job of the message, each model tried and why and how it ended, its steps with
    their times, the watch's notes, its thinking (kept there, not printed) and its answer;
  - headless (stream-json): job_start (with why), job_step, job_switch, job_watch, job_end (with the numbers).

## 0.1.180 (2026-12-15)

- **The Models page's settings stay one line again** (with the filters: two rows), on a wide screen and a
  laptop: with the folder's mode and picks there, the settings show their icons only below 2300 px (each says
  what it is on hover), and the lists are a little tighter below 1400 px.

## 0.1.179 (2026-12-15)

- **Workers: "the orchestrator"**: only the orchestrator's model(s) do the jobs, so one model (or the few you
  picked to orchestrate) does everything. On the settings page the workers setting is a list to click: all,
  the orchestrator, or the ones you picked; in the CLI `/workers orchestrator` (and in /workers' picker). The
  status bar says "workers: the orchestrator".

## 0.1.178 (2026-12-15)

- **The folder's mode and picks on the settings page** (Models, the first settings): orchestrator or manual;
  orchestrating, the orchestrator ("auto" or N picked) and the workers ("all" or N picked), each with × to go
  back; manual, the models that answer. Tick models in the table and press Orchestrator or Workers (manual:
  Use these) to pick them. The HeartCode open in that folder takes it at once (after the task at work), every
  tab of it. Orchestrating, the helper picks (manual mode's) are left out: the row stays one line.

## 0.1.177 (2026-12-15)

- **/workers**: which of your models take the orchestrator's jobs, per folder: all (the default) or the ones
  you tick. Only uncensored ones for this folder: /workers, type "uncensored", Alt+A, Enter. `/workers all`
  goes back. The same model ticked in /workers and /select_model: that one model does everything. The status
  bar says "workers: N picked".
- **Alt+A / Alt+N in a picker with a filter typed**: tick or untick only the ones it shows (was: all of them).
- The orchestrator's and the workers' pickers start with nothing ticked (auto / all until you pick).

## 0.1.176 (2026-12-15)

- **Pick the orchestrator's model**: in orchestrator mode, /select_model now picks the orchestrator (one, or
  several in order: the next takes over when one fails) and stays in orchestrator mode; workers still come
  from all your models. "auto" goes back to HeartCode picking the best. Manual mode's pick is its own: each
  folder keeps both, and switching /mode doesn't lose either. `-p --orchestrate -m <model>`: that model
  orchestrates. The status bar says "orchestrator <model> (auto)" or "(N picked)".
- **/select_model auto** means auto even when a provider has a model named "auto" (that one is listed with
  its provider's name, "flm auto"); "auto" is the first suggestion.

## 0.1.175 (2026-12-15)

- **Alt+arrow keys work in macOS Terminal**: with "Use Option as Meta key", Option+Shift+↓ (to the bottom), Option+↓
  (a page), Option+PgUp/PgDn arrive as ESC ESC[…; Node's readline dropped the Alt (Option+Shift+↓ scrolled 3
  lines instead). They're read right now, and so is xterm's Meta modifier (ESC[1;10B, which split in two).
- **/select_model**: folding the only provider that matches a filter no longer says "nothing matches".
- **The orchestrator watches its workers** (as Nibedita does): every 30 s what each did is written down; every
  minute a cheap model says whether it's on track (not: stopped, the next model takes the job with what was
  done); no sign of life for 7 minutes: nudged; 10: stopped. HEART_WATCH shortens them, to try it out.
- **A worker that stops without a final answer** counts as failed: the next model takes the job.
- **A test suite, for real** (`npm test`): HeartCode is run headless and in full screen on a pseudo-terminal
  (keys typed, the screen read), and real models answer: free providers that need no key, the ones that are
  down today and two that always fail included. 36 tests: every slash command, the pickers, every scrolling key
  in every form terminals send, tabs, pasting and dropping, the settings page, saving and resuming, model
  failures and fallback, key hiding, the orchestrator (its own model failing over, research first, jobs).
  It runs in a sandbox (its own HEART_HOME and HOME), checks your ~/.heart is untouched and fails on any crash
  logged. `--ui` without models, `--only`/`--name` for some, `--model` to add one of yours.

## 0.1.174 (2026-12-15)

- **Orchestrator mode** (interactive's default; `/mode manual` for the old way, remembered per folder;
  `heart -p --orchestrate`): one model plans, reads, searches and checks; every change, command and check is
  a job for a worker. A job has a kind (code, bugfix, ui, review, research, shell, data, writing) and a size
  (small, medium, big, hardest); HeartCode gives it to the best of your models for it (the new rankings: each
  category's level, free first when nearly as good, the track record), like Nibedita's ladder:
  - it fails: the next two of that level try at once, each in a copy of the project (you're asked first),
    the better result brought over; those fail too: the best one level up; the top fails: stopped, with what
    each model ran into;
  - rate-limited, down or out of credit: no failure, the next of the level takes it, that model left out
    for 30 minutes;
  - a coding job waits for a research job first (docs, versions, known causes);
  - several jobs at once: you're asked each time;
  - the orchestrator's own model: the best of yours for planning and long work that calls tools; the next
    takes over when it fails.
- **The status bar** says "orchestrator <model>", and the jobs at work and their models.

## 0.1.173 (2026-12-15)

- **Model rankings from many sources**: besides LMArena, HeartCode now reads Terminal-Bench, Aider's polyglot
  list, BigCodeBench, SWE-bench Verified, EQ-Bench (and its creative writing list) and Epoch AI's index, each
  kept in `~/.heart/rankings/` and fetched again when a day old, in the background (what's kept is used
  meanwhile; a failed fetch keeps the old data and says why). Names are matched more carefully (maker and
  router prefixes, dates, quantization tags, effort and size suffixes; "gpt 5" is not "gpt 5.1").
- **A score and a level per kind of work**: coding, web & UI, agentic, research and writing, 0 to 1, from the
  rankings that measure it (a name guess for a model no ranking knows), small / medium / big / hardest at
  40, 60 and 80 points; a model keeps its level unless it is more than 5 points past a boundary. A model's own
  results blend in (weight jobs / (jobs + 5)): the track record now also keeps a quality for each result
  (right first time 1, after retries 0.8, failed 0, you unhappy -0.5), per kind of work.
- **Free or paid**: from the provider's own list (a price of zero, billing_mode "free", free: true), ":free" in
  the id, then models.dev. On the settings page, a model's name tooltip shows its scores and levels and which
  sources know it; Update model info's tooltip shows how each source went.

## 0.1.172 (2026-12-15)

- **Headless (-p) doesn't let its model set HeartCode up**: no manage tool there (providers, keys, models,
  settings are the calling program's to set), and the HeartCode guide says not to change them by hand either.
  An editor (ACP) keeps it: a person is there.

## 0.1.171 (2026-12-15)

- **Session numbers**: each folder's sessions are numbered 1, 2, 3… in the order they began. The header
  shows "session #3", /resume lists them by number, and `heart --resume 3` opens one (ids still work).
- **"Opening the session…" right after Continue? Yes**: drawn before the work starts, so the screen is
  never blank while a session (or its tabs) opens; how long it took is in the log, to find what's slow.

## 0.1.170 (2026-12-15)

- **Providers and the model list, by asking**: "add a provider … with this key", "put X as #2", "take Y off
  the list", "switch Z off": the manage tool does them through the settings page's own code (checked and saved
  as there). Removing a provider asks first. A model given for one run (-m) no longer becomes #1 on disk.
- **API keys go in, never out**: every tool result has the providers' keys, the Telegram token and
  HEART_API_KEY / OPENAI_API_KEY replaced with "[an API key, hidden]" (a config file read, `env`, a grep),
  so a model can't see one to tell. Asked for a key, it says it can't be shown and points to /settings.

## 0.1.169 (2026-12-15)

- **HeartCode knows itself**: a `heartcode` guide, built from what this HeartCode has (every slash command,
  the keys as bound now, each setting with its value and what it takes, the settings page, `--help`). A
  message that names HeartCode gets it at once, so "which key opens the logs?" is answered right, not guessed.
- **…and changes itself when asked**: the manage tool now sets every setting of the settings page's
  General (theme, context, Give up, Stalled, Tests wait, logs, effort, and each on/off feature), checked as the
  page checks them, saved, and taken in at once in every tab. More permissions still ask first; keys,
  providers and the model list stay on /settings.

## 0.1.167 (2026-12-15)

- **SKILL.md up to date**: the `set_effort` control request; models whose test failed in the last 12
  hours are skipped; the tool and image tests; Test all's speed; replies that break off, come back empty
  or are stopped by a filter go to the next model; the thinking effort dropped for a provider that refuses it.

## 0.1.165 (2026-12-15)

- **/effort**: changes the thinking effort right in the CLI: `/effort high` (or low, medium, default), or
  `/effort` alone to pick. Saved like the settings page's, shown in the status bar.
- **Headless**: `--effort` as before, and now a control request in stream-json input,
  `{"type":"control_request","request_id":"1","request":{"subtype":"set_effort","effort":"high"}}`,
  applied after the messages before it, for that run only (not saved).

## 0.1.164 (2026-12-14)

- **Import is safe to repeat, and carries Tests wait**: importing a track record takes the larger count of
  each model instead of adding (the same file twice changes nothing); "Model list and helpers" now carries
  the Tests wait setting, so the page matches after an import.

## 0.1.163 (2026-12-14)

- **Export and import carry what sorts and shows the models**: four more parts, each ticked on its own:
  **Test results** (merged per model, the newer one stays; their times are kept, so the 12 hours still
  count), **Model profiles** (what each model was tested or set to do, its quirks and measured window;
  merged without wiping what's here), **Track record** (the counts added) and **Fetched model lists**
  (taken when a provider has none here; the biggest part). Imported models get their models.dev profile
  at once. Importing the lot into an empty home gives the same Models page: same order, tags, results.

## 0.1.162 (2026-12-14)

- **/select_model: Space folds a provider while you filter too**: with a filter typed, Space or Enter on a
  provider's name shuts or opens its group (as without a filter); a new filter opens them all again.

## 0.1.161 (2026-12-14)

- **Import & export carry API keys when you choose**: Export's "Include API keys" (off) now says the file
  holds your secrets. Import shows "Import API keys (n in the file)", on when the file has keys: ticked, the
  providers' keys and the MCP servers' env and headers come in; unticked, they're left out and yours stay.
  An empty or masked key never replaces one you have.

## 0.1.160 (2026-12-14)

- **No more frozen keys**: Space or Enter on a provider's name in /select_model with a filter typed froze
  HeartCode (an error in the key handling stops Node's readline reading keys for good). Fixed, and any
  error in handling a key is now logged and said, and the keys keep working.
- **Saving a long chat no longer freezes the screen** (it's saved every few seconds while it works):
  - a branch (/rewind, /tree) is written once, as a file of its own, not again at every save;
  - the screen's log goes in parts of 2,000 lines, a full part written once (a 104,000-line chat: 19 MB
    rewritten each time, now 5 ms);
  - a branch no longer keeps binary files (APKs: one chat had grown to 581 MB and could no longer be
    opened), nor a file it can't read as "not there" (going back to that branch would have deleted it).
- **A chat with a lost part opens**: only that piece is missing (it used to be the whole chat), and a
  chat moved into its project writes the parts it needs there.
- **Commands in big folders don't freeze the screen**: the before/after look at the files a command
  changed (20,000 files: about 5 seconds frozen per command) is read in the background now.
- **Resuming a long chat is faster**: lines with no Markdown in them are left alone (1.1 s → 0.06 s).

## 0.1.159 (2026-12-12)

- **A failed model test counts for 12 hours**: after that the model is treated as untested again (a failed
  image test no longer turns its images off, helpers no longer skip it); the result stays on the Models
  page, dimmed and marked old.
- **A model that failed its test is skipped when HeartCode picks the next model** (the start of a message,
  after a failure, a handover) while its result is under 12 hours old, unless every model failed.

## 0.1.158 (2026-12-12)

- **One answer, one Result block**: an answer HeartCode sent back ("not finished yet", the gave-up push, a handover)
  is taken off the screen, so its rewrite no longer shows the same answer and Result block twice. A held answer
  is shown only when it's the final one, and a repeat that contains the answer still on screen isn't printed again.

## 0.1.157 (2026-12-12)

- **Image test**: a model marked as seeing images (by you or models.dev) is shown two solid-colour pictures,
  picked at random, when it's tested, and must name each colour. One that gets it wrong (free-ai said "Blue"
  for red) no longer gets images; one of your models that passed describes them to it instead. Settings
  shows "✗ images" on it. A test that timed out or hit a busy provider leaves it as it was.

## 0.1.156 (2026-12-12)

- **No "lines below" with nothing to scroll**: the wheel (or a scroll-up key) with the whole conversation
  already on screen does nothing, instead of showing "↓ 3 lines below · held here for reading".

## 0.1.155 (2026-12-12)

- **Dropped screenshots go in quoted too**: macOS puts a narrow space (U+202F) before "PM" in screenshot names,
  which split the path in two, so it stayed "\ "-escaped. Only normal spaces separate dropped files now.

## 0.1.154 (2026-12-12)

- **Dropped files go in quoted**: a file or folder dragged into the prompt (Terminal sends it with "\ " for
  each space) is put in as '/path/with spaces.png', one per file, also when the terminal already quoted it;
  a path with a single quote gets double quotes. A paste that is not all existing paths is unchanged.

## 0.1.153 (2026-12-11)

- **Test all keeps its pace to the last model**: a provider that said 429 was cut to fewer tests at a
  time and stayed there, so the end of a long run crawled (one model per timeout). It now grows back
  after 10 quiet seconds, and when only a few providers are left they share the free slots (96 in all)
  instead of 8 each. (A fake provider that rate-limits and hangs: 394s before, 98s now.)

## 0.1.152 (2026-12-11)

- **Model lists are loaded only when you ask**: the Providers page no longer asks providers for their
  model lists when it opens or redraws (it showed what was saved), "Get from models.dev" no longer
  re-asks them, and a provider that is switched off is never asked. Tick providers (the box on each
  header) and press **Load models** in the bar to load just those lists (off ones are skipped). A provider
  you add or change still loads its list once.

## 0.1.151 (2026-12-11)

- **Test all is much faster**: a provider's models are tested 8 at a time (was one at a time, so a
  provider with 700 models took hours), up to 96 tests at once in all; a provider that says it's busy (429)
  pauses as before and is then tested with fewer at a time. A test no longer retries a 429 or a server error
  quietly for seconds: a dead model (refused key, no credit, no such model) now ends at once with its real
  reason, not "no answer within 19 seconds". 80 models on 4 providers: 382s before, 103s now.

## 0.1.150 (2026-12-11)

- **Add CLIs opens with nothing ticked**: the installed CLIs are no longer ticked for you. **Select all**
  ticks the installed ones only (the ones to install stay as they are) and **Select none** clears them.

## 0.1.149 (2026-12-11)

- **Set up several models at once** (Models page): tick the models (or Select all), press **Set up...**
  in the bar, and set helper on/off, each job, tool calls, thinking, images, streaming and the context
  window for all of them in one go. A field left on "keep" stays as it is on each model (it says all on,
  all off or mixed); helpers are saved in one go, the abilities as the single Edit does.

## 0.1.148 (2026-12-11)

- **A big Cmd+V paste in macOS Terminal says to use Ctrl+V**: Terminal handles Cmd+V itself (HeartCode
  never sees the key, so it can't be blocked) and feeds the text slowly, holding your keys; when one
  comes in, a line under the box says Ctrl+V pastes at once.

## 0.1.147 (2026-12-11)

- **Ctrl+V pastes the clipboard at once**, as in opencode and Claude Code: HeartCode reads it itself
  (pbpaste, PowerShell, wl-paste/xclip/xsel), so macOS Terminal's slow Cmd+V feed is never used and you
  type straight on. Tried in a real Terminal: 987 and 16,000 lines, label and typed keys in 0.15 s.

## 0.1.146 (2026-12-11)

- **A paste in macOS Terminal: the clipboard saved to a file, one label, nothing else**: when a paste
  starts, HeartCode takes the clipboard, saves it and shows `[Pasted N lines: …]` at once; the rest of
  Terminal's slow feed is dropped quietly (no counter, no text, no extra labels). The 0.1.145 trick
  (dropping the feed in the kernel) is gone: Terminal kept sending, and the rest came in as pieces.

## 0.1.145 (2026-12-11)

- **A big paste in macOS Terminal is in at once, and you type straight on**: Terminal hands a paste over
  1 KB every 0.1 s and holds your keys behind it (100 KB: 10 s frozen). Now, when one starts, HeartCode
  takes the text from the clipboard, saves it to the file and shows `[Pasted N lines: …]` right away,
  and has the terminal drop the rest of the slow feed, so the next key you press comes through.

## 0.1.144 (2026-12-10)

- **A paste of more than 5 lines is saved to a file**: `~/.heart/outputs/pastes/paste-2026-12-10-23-13-59.txt`,
  and the box shows `[Pasted 1001 lines: ~/.heart/outputs/pastes/paste-….txt]`. That goes in the message
  as it is and the model reads the file (no asking: it's one of HeartCode's saved outputs). Backspace right
  after one removes it whole; 5 lines or fewer go in as text.

## 0.1.143 (2026-12-10)

- **A big paste shows as `[Pasting ~N lines…]` from its first piece**, counting up, and `[Pasted ~N lines]`
  takes its place when it's in. macOS Terminal passes a paste on at 1 KB every 100 ms to every program
  (its tty I/O thread does: 1024 bytes of a pending write, then a 0.1 s wait; the kernel pty takes 1022
  of each in raw mode) and holds keys pressed meanwhile behind it; nothing a program writes or enables
  changes that, so the 0.1.142 cursor save/restore per piece is gone.

## 0.1.142 (2026-12-10)

- **A big paste in macOS Terminal should come in fast, as in opencode**: Terminal sends a paste in 1 KB
  pieces and waits about 100 ms before the next one unless the program writes something back; HeartCode
  wrote nothing until the paste was in (10 KB a second: seconds of waiting). Now it answers each piece
  with an invisible save/restore of the cursor.

## 0.1.141 (2026-12-10)

- **A big paste shows when it's really in, as opencode's does**: since 0.1.138 it showed from the clipboard
  after a moment while macOS Terminal was still passing the rest on (about 10 KB a second, to any program),
  so keys pressed then waited seconds: it looked frozen. Now `[Pasted ~N lines]` appears when the paste
  is done and you type straight on (measured: 0.4 s).

## 0.1.140 (2026-12-10)

- **A big paste shows as `[Pasted ~985 lines]`** in the input (more than 10 lines, or 2000 characters),
  highlighted, as opencode does; the text itself goes to the model when you send. A second, different one
  is `[Pasted #2 …]`; Backspace right after one removes it whole.

## 0.1.139 (2026-12-10)

- **No "Pasting… KB" note**: a big paste shows from the clipboard in about a second and nothing more is
  said while macOS Terminal finishes passing it on (it holds keys pressed meanwhile until then, for any
  program: Claude Code and opencode wait the same).

## 0.1.138 (2026-12-10)

- **A big Cmd+V / Ctrl+V paste shows at once**, no separate key: macOS Terminal feeds a paste about 10 KB
  a second, so HeartCode reads the clipboard itself once a paste passes 2 KB and starts as the clipboard
  does, puts all of it in, and lets the rest of the feed go by (137 KB: on screen in about a second, was
  13 s). A paste that isn't the clipboard (over SSH, …) comes in as it arrives. Alt+V (0.1.137) is gone.

## 0.1.137 (2026-12-10)

- **Alt+V pastes the clipboard at once**: macOS Terminal feeds a paste to any program at about 10 KB a
  second, so a big Cmd+V paste kept the terminal busy for a minute. Alt+V reads the clipboard itself
  (pbpaste, PowerShell, wl-paste, xclip, xsel): 370 KB in under a second. Not over SSH.
- **A slow paste says how far it is**: "Pasting… 37 KB so far", instead of looking stuck.
- **A paste the terminal doesn't mark (no bracketed paste) is one paste**: it came as typed keys, a redraw
  each (300 lines wrote 40 MB to the terminal and froze it), and each line was sent on its Enter. Now
  it goes in the box at once (49 KB written), line breaks kept; a typed line with its Enter still sends.

## 0.1.136 (2026-12-10)

- **A big paste shows at once**: each pasted character was a key press that redrew the box and looked up
  the suggestions, so the time grew with the square of the size (61 KB took 80 s). The paste is now put
  in the text once, when it ends (500 KB: under 0.2 s).
- **The input box shows up to 10 lines** (was 3), pasted or typed; the rules above and below say how many
  more lines are hidden. A question's own answer box stays at 3.
- **An `@file` you pick is followed by a space** (Tab or Enter), so you go on typing; a space already
  there isn't doubled.

## 0.1.135 (2026-12-05)

- **CCode lists only models it has a key for**: its list had Anthropic's and OpenAI's built-in models
  with no key ("No credentials configured for provider anthropic" when used).

## 0.1.134 (2026-12-05)

- **A CLI's steps in `--output-format stream-json`**: each as a `tool_use` (an MCP tool as
  `mcp__server__tool`), one that failed with an error `tool_result`, as Claude Code sends its own; they
  were only on the screen.

## 0.1.133 (2026-12-05)

- **The CLIs Nibedita runs, run the same way here**: added CCode, SparrowCodes, and the free ones run
  once per message, free-code, Neuron, Omi and Clixad (as `clixad-pow`, the
  [Clixad-pow](https://github.com/p32929/Clixad-pow) fork with a headless mode; it has full permission
  always, so only with "do everything"). Removed Junie, Cline, Qwen Code and AlphaCode.
- **Your MCP servers go to the CLI** that answers a message, for that run only (its own config is never
  changed): over ACP, Claude Code's `--mcp-config`, Codex's `-c mcp_servers`, opencode's inline config,
  Copilot's `--additional-mcp-config` (it refuses programs over ACP), a config folder of the run's own for
  CCode, Neuron and Omi, and free-code's loader. Their tools show by their names, `server__tool`, however
  the CLI calls them (Antigravity's "Run mcp_x_y").
- **Models marked free or paid** as each CLI says (Kilo's and opencode's prices, Clixad's free turns,
  credits, a plan's models), with a **paid** tag beside the free one; Vibe's models that need a higher
  Mistral plan are listed too. Lists are read again once.
- **No asking**: Cursor runs with `--yolo --approve-mcps --trust` on "do everything".
- **A failure is a failure**: Codex reconnecting on the way no longer fails a turn that then completed;
  an answer that's only the CLI refusing ("Error: … model not available", "Upgrade your plan to
  continue") moves your list on; out of credits or tokens isn't called "not signed in".
- Install routes: npm first for Claude Code, opencode is `@opencode/cli` (2.x).

## 0.1.132 (2026-12-04)

- **A reply its provider's filter stopped goes to the next model**: `finish_reason` `content_filter`,
  `content-filter`, `SAFETY`, `refusal`, `blocked`… (the reply then is the provider's words, "The request
  was rejected because it was considered high risk", taken for the model's answer). With other models it's
  a failed request: what was shown of it goes, the next model answers (its provider's other models wait
  their turn, as after any error), and it doesn't count against the model's track record. One model alone:
  as before.

## 0.1.131 (2026-12-04)

- **A reply that breaks off goes to the next model**: a stream that ends with neither a reason it ended
  (`finish_reason`) nor `[DONE]` is its provider failing, as an error would be: with other models, the next
  one takes over and goes on from what came (the answer is the pieces together). It was the same model,
  asked to go on, three times. A reply that ran out of room (`length`) still goes on with the same model.
- **An empty reply goes to the next model at once** (it was four in a row first). One model alone: asked
  again, as before.

## 0.1.130 (2026-12-03)

- **A finished reply is finished**: at `[DONE]`, or 3 seconds after a reply said why it ended, even when
  its provider keeps the connection open. It was read on until the stall limit: a reply already on screen
  then counted as stalled, and the next model answered the same message again (the answer twice); with
  one model it was waited on for good.
- The message being answered, sent again while it works (Enter twice, or ↑ Enter): said ("That is the
  message being answered now"), not queued; Enter again sends it once more.
- **It doesn't give up early**: an answer ending with ❌, ⛔ or 🟡 is weighed against what the model
  really did this message: a ❌ or ⛔ line without `tried: …`, or, for a request to find something, fewer
  than 3 different web searches and 2 different sites (unless helpers looked), sends it back with the ways
  it probably hasn't tried, at most twice a message; after that a ❌ is "stuck" as before. The terminal.
- Typing in a question works like the input box: past its rows the newest stay in sight, with the cursor,
  and "↑ 3 more lines" says what's scrolled out.
- Settings → Models: the `#` column is each model's place in the list HeartCode uses, whatever the sort,
  and the real #1 is the green one.
- What HeartCode keeps in a project for itself stays out of git: `.heartcode/models.json` and
  `.heartcode/versions/`. This repo: `.claude/` in `.gitignore`; the npm package no longer carries
  `.claude/` and `.githooks/`. SKILL.md describes the `### Result` block (not the old `done` tool).

## 0.1.129 (2026-12-02)

- Less empty space above the input: at most two empty lines under the conversation, and one above
  "thinking" while HeartCode works (it was three, plus the conversation's own: four in all).

## 0.1.128 (2026-12-02)

- **Alt+J joins the queued messages into one**, to see and change them as one message (Enter in the
  list puts it in the box). Commands stay apart and run after it. The queue line and the list show the
  key when there are two messages or more. (By default, queued messages already go together when the
  answer is done; Alt+M switches that.)

## 0.1.127 (2026-12-02)

- **Queued messages: one line, and a list to manage them.** While HeartCode works, what you queued
  shows as one line: the latest, and "+3 more queued". ↑ in an empty box (or a click on that line)
  opens them all: ↑↓ pick one, Delete or Backspace removes it, Enter puts it back in the box to
  change, Esc closes the list (it doesn't stop the task). Alt+X removes them all, at any time.

## 0.1.126 (2026-12-01)

- Two test files committed by mistake in 0.1.118 (`tab.mjs`, `home3/config.json`: a settings-page
  check and its made-up config) are gone.

## 0.1.125 (2026-12-01)

- A reply that's only the Result block (after "is every part done?" or a review) is checked and
  reviewed together with the answer before it: a file that answer names, and that isn't there, is
  still caught.

## 0.1.124 (2026-12-01)

- **A finished answer ends with a `### Result` block**, as in Nibedita: one line per part of your
  request, each starting with its state: ✅ done and checked, ☑️ done but not checked, 🟡 partly,
  ❌ failed, ⛔ blocked, ❓ a question for you. It replaces the done tool, which small models forgot
  to call (then HeartCode had to ask, a request each time). HeartCode's own checks, the browser
  check and the review still run when the block comes: a ✅ doesn't get past them.
  - No block after working on the task: asked whether every part is done and checked; it answers
    with only the block, which is added to its answer before (for the notification, the wrap-up).
  - ❓ or ⛔: it stops and waits for you, and the notification says "⏳ Waiting for you".
  - ❌ or 🟡: taken as stuck (find the cause, try another way, the next model), as its words were
    before; ❌ as the final answer: "❌ Failed" in the notification and in the model's track record.
  - `heart -p` and another program's own system prompt (Nibedita): unchanged.
  - A Result block is never taken for a provider's error text, even when a ❌ line names a 401.

## 0.1.123 (2026-12-01)

- **↑/↓ go through your earlier messages while HeartCode is answering too**, as at the prompt: what you
  were typing comes back with ↓, and a queued message still comes back first with ↑ in an empty box.
  Still going through them when the answer ends: you keep your place.

## 0.1.122 (2026-12-01)

- The keys show where you need them: scrolled up, the "↓ lines below" row now also says
  "Alt+, Alt+. your messages" (on a narrow screen, "held here for reading" makes room first).

## 0.1.121 (2026-12-01)

- **Alt+, and Alt+. jump between your own messages** in the conversation: Alt+, goes to the
  message you sent before, Alt+. to the one after. Each lands on the top row, lit for a moment, with
  "Your message 3 of 12" below. Past your last message you're back at the bottom. It works from
  wherever you've scrolled to, also while HeartCode is working, and only moves the view. (Alt+[ and
  Alt+] would clash with the terminal's own key codes.) In /help; keybindings.json can move them
  (prev_message, next_message).

## 0.1.120 (2026-11-30)

- Settings → Models: **Move to top / Move to bottom** for the selected models. They go to the top or
  bottom of the list as it's sorted now, and the rest keep that order. Saved at once; the sort is cleared,
  since the list is now in your own order.

## 0.1.119 (2026-11-30)

- Settings → Models: **sort, search and filter while a test is running**. Only changes to the list
  (dragging, selecting, editing or removing a row, the helpers) still wait for the run to end.

## 0.1.118 (2026-11-30)

- Settings → Models: the List tab shows how many models are in your list, like Providers shows its count.

## 0.1.117 (2026-11-29)

- **Refetch a provider's model list**: Settings → Providers has a Refetch button on each provider. It
  asks the provider for its models again, instead of using the list saved from before. Try again,
  after a list couldn't load, now asks again too.

## 0.1.116 (2026-11-29)

- **Saving a long session is about 5× faster**: what never changes once made (the conversation as it
  was before each compaction, and files as they were before a change, kept for /rewind) is written
  once, to its own file beside the session (`<id>.parts/`), instead of again at every step. On a real
  31 MB session: each step's save from 105–150 ms to 21–26 ms, the session's file from 31 MB to 7 MB,
  listing sessions twice as fast. Nothing is lost: the model's conversation, /rewind and /tree work
  as before, and older session files still open.

## 0.1.115 (2026-11-29)

- **The error-reply check is more careful**: with a single model (no one to hand over to) it's off,
  so a real answer can't be turned into a failure; and a reply about something your message asked
  about ("what does 401 Unauthorized mean?") isn't taken for an error. When every model fails, the
  hint follows what they said (a refused key: check the keys), not "check your connection".

## 0.1.114 (2026-11-29)

- **When no model can answer, it says why and what to do**: each model tried with its reason in
  plain words (key refused, rate-limited, couldn't reach its provider, not available…), then one
  hint: check the keys on /settings, wait or add a provider, check the connection. Before, the last
  raw error with its URL.

## 0.1.113 (2026-11-29)

- **Guided mode (small models) no longer waits forever for an answer**: its question is asked like
  the other mode's, with "Decide yourself" or "Something else" (type an answer there); unanswered
  for 30 seconds, the model decides and says what it assumed.

## 0.1.112 (2026-11-29)

- **Plain reasons when another model takes over**: "↻ m2 takes over · m1 hit its rate limit", "…
  m1's key was refused", "… m1 isn't available at its provider", "… m1's provider couldn't be
  reached", "… m1 didn't answer in time", "… m1 answered with an error", instead of the raw error.
  When your #1 is skipped at the start of a message: "↻ glm-5.3-flash takes over from
  claude-opus-5.5 · claude-opus-5.5 failed most of its recent tasks (/select_model to choose)".

## 0.1.111 (2026-11-29)

- **A model that answers with an error is treated as failing**: a short reply that is only the
  provider's error ("Error: rate limit exceeded", {"error": …}, "401 Unauthorized", "insufficient
  balance") is taken off the screen and the next model answers instead, as when the request itself
  fails (a rate limit is waited on like one; a key problem goes straight to the next model).
  Normal answers that mention errors ("fixed the error in login.js") aren't affected.

## 0.1.110 (2026-11-29)

- **A running command shows its output as it comes**: its last three lines under its step in the
  conversation, updated while it runs, in the same place and style as when it's done.

## 0.1.109 (2026-11-29)

- **`/select_model` groups your models by provider**, each group folded to one line ("▸ cent  23 ·
  all ticked") except the one in use. → or Enter opens a group, ← shuts it (← on a model shuts its
  group); typing filters across all of them, open. The question on Enter names the provider too.

## 0.1.108 (2026-11-29)

- **`/update` restarts HeartCode by itself**: after installing, it starts the new version in the
  same terminal, with every tab and conversation open again where it was (no "continue?" question).
  If another tab is still working, it asks first.
- **Installed in another window?** The notice and the status bar now say `/update`, which restarts
  into the version that's already there (nothing downloaded again).

## 0.1.107 (2026-11-29)

- **Enter on a model in `/select_model` asks what you meant**: on auto every model is ticked, so
  Enter on one used to take them all, which is auto again. Now, when other models are ticked, it
  asks: just that model, or the ticked ones.

## 0.1.106 (2026-11-28)

- **Updated while it was open? HeartCode says to restart.** A HeartCode keeps running the code it
  started with, so one left open while `npm install -g heartcode` ran in another window still
  behaved like the old version. Now it notices the newer version on disk within a minute and says
  "restart it to use 0.1.x" (also in the status bar).

## 0.1.105 (2026-11-28)

- **A newer HeartCode is noticed while HeartCode stays open**: npm is asked at start and then every
  hour, so one left running hears of a version published after it started (said once per version,
  then kept in the status bar). Before, only a restart found it.

## 0.1.104 (2026-11-28)

- **"Runs everything" now really runs everything: it never asks.** Writing the folder's HeartCode or
  git settings (`.heartcode/hooks.json`, `mcp.json`, `format.json`, `prompts/`, `skills/`, `.git/`)
  no longer stops to ask, and neither does a folder's own HeartCode setup at start (it's used). The
  same holds headless (`-p`) and in editors. The other modes still ask about those files.

## 0.1.103 (2026-11-28)

- **"Runs everything" no longer stops to ask about a model's own files in `.heartcode/`** (a test
  script it keeps there, say). The question is kept for what can run commands or steer HeartCode:
  `.heartcode/hooks.json`, `mcp.json`, `format.json`, `prompts/`, `skills/`, and git's `.git/`.

## 0.1.102 (2026-11-27)

- **Import & export your settings** (`/settings` → Advanced → Import & export): tick what goes in the
  file — providers and CLIs, the model list and helpers (with abilities set by hand), MCP servers,
  skills, prompt changes — and whether API keys go too (off by default; without them, MCP servers'
  env and headers stay out as well). Importing shows what the file has, with the same tickboxes, and
  merges: it adds and updates what has the same name, and removes nothing of yours.
- **A CLI that isn't installed on this computer comes in switched off** (tagged "not installed" on
  Providers). Switching it on asks to install it first, then switches it on once it's in; Turn all on
  and Turn on N providers leave those off and say so.

## 0.1.101 (2026-11-24)

- **Room above the status line**: three empty rows between the conversation and "thinking · 27s"
  while it works (one on a short terminal), so the two don't run together.

## 0.1.100 (2026-11-24)

- The 0.1.99 note named the wrong key for the whole plan: it's Alt+L.

## 0.1.99 (2026-11-24)

- **One quiet row under the conversation while it works**: what's happening in a few words
  ("thinking", "running a command", "searching the web"), the plan's progress and helpers as a
  count ("plan 2/5 · 2 helpers"), the time, and Esc. The command, its output, the helpers' doings
  and the plan's steps are no longer listed there: what's being done is in the conversation above
  (each step as it runs). The whole plan: Alt+L (`show_plan`) as before.
- **The ♥ by the input beats while HeartCode works on your message** (lub-dub, then a rest).

## 0.1.98 (2026-11-24)

- **No more stray lines under the spinner.** A multi-line command (a script run with `node -e "…"`,
  a heredoc) put its line breaks into the spinner ("running … › its last output line") and into its
  step ("✓ Run …"); the terminal wrote them on rows the screen didn't track, which stayed there
  ("s = s… › ok · 8m 53s") or scrambled the lines around them. Both are one line now, and nothing
  drawn under the conversation can carry a line break or a tab.

## 0.1.97 (2026-11-24)

- **`/update` shows the whole changelog**, newest first, with the versions since yours marked
  `· new`; PgUp/PgDn or the mouse wheel scroll it (↑↓ still choose Update now / Not now). It said
  "no changelog found": it was read from GitHub's main branch, which can be behind npm; now it's
  the changelog of the version on offer, from its npm package.
- Any question with a long text above its choices scrolls the same way.

## 0.1.96 (2026-11-24)

- **A test no longer passes a model that only seemed to answer.** Asked to reply "OK":
  - **Answered with an error** (`✗ error reply`): its answer is an error as text ("doesn't have enough
    credits", "Upgrade your plan", `Model "…" is not available`): the request went through, the
    model doesn't work.
  - **Didn't answer** (`✗ off-topic`): something else altogether (an image or audio link, a safety
    verdict, a persona's greeting): likely not a chat model.
  Both count as not working (helpers, Doesn't work) and are in the Result filter. Results already
  saved are judged the same way, without testing again.

## 0.1.95 (2026-11-23)

- **The Providers page, rewritten**: one state (the filters, the folds, the ticked models) and one way
  to draw it, so what you see always matches what you did.
  - **Search and Free only filter the models again** (0.1.94 broke them).
  - Every row is a real row (no more redrawn windows of a long list): ticks, folds and your place in
    the list stay put while lists load, tests finish or the list changes; scrolling doesn't jump.
  - Ticks are kept while you search or filter; the bar says how many are ticked but not shown.
  - A search shows folded providers open while it's typed; your folds come back after.
  - Collapse all / Expand all and Select all work on what the filters show.

## 0.1.94 (2026-11-23)

- **On Providers, models with "auto", "free" or "default" anywhere in the name come first** under
  each provider (routers, free models, a CLI's default), then the rest by name or price.

## 0.1.93 (2026-11-23)

- **Turn just the selected providers off or on**: tick providers (their own box, or any of their
  models) and the bar under the list has **Turn off N providers** / **Turn on N providers** for those
  only; the button at the top says **Turn N selected off/on** while some are ticked, and **Turn all
  off/on** when none are.

## 0.1.92 (2026-11-23)

- **Test all runs at most 10 tests at a time**: still one model at a time from each provider, but with
  more than 10 providers the rest wait for a free place (a provider paused for a rate limit doesn't
  hold one). Stop still ends it at once.

## 0.1.91 (2026-11-23)

- **Save list works with thousands of models**: it said "too big" (each model went with everything
  shown about it, over the page's 1 MB limit); now only each model's provider and name are sent.

## 0.1.90 (2026-11-23)

- **No dialog on the settings page is bigger than 80% of the window**, either way; what doesn't fit
  scrolls inside it, and its buttons (Cancel, Add, Save…) stay in view at the bottom.

## 0.1.89 (2026-11-23)

- **An icon before each provider's name** (Models list, Providers, "HeartCode uses"): a terminal
  `>_` for a coding CLI, a server for an API provider; hover says which. The list's Provider column
  is a little wider for it.

## 0.1.88 (2026-11-23)

- **Select all on Providers selects every model shown again**, on or off (0.1.86 left out the
  providers switched off). To leave those out, tick **On only**: they're hidden, so not selected.

## 0.1.87 (2026-11-23)

- **All / Providers only / CLIs only** on Providers (beside Sort): show every provider, only the API
  ones, or only the coding CLIs. Select all picks what's shown. Kept for next time; All by default.

## 0.1.86 (2026-11-23)

- **Select all on Providers picks only the providers that are on**: turn off the ones you don't want,
  tick the box at the top, Add: only the on ones' models are added (a provider's own box still picks
  its models, on or off). The providers that are on come first; **On only** (beside Free only) hides
  the ones that are off.

## 0.1.85 (2026-11-23)

- **Turn all off / Turn all on** on Providers (beside Collapse all): every provider's switch in one
  click. Off keeps each provider and its models in your list; HeartCode skips them until it's on.

## 0.1.84 (2026-11-23)

- **+ Add CLIs** (Providers, beside + Add a provider): every coding CLI on one dialog with a checkbox.
  The installed ones not added yet come ticked; untick what you don't want (or Tick all / Untick all)
  and **Add N CLIs** adds them all at once, their models loading side by side. One not installed has
  its Install button there (ticked once it's in); one added already shows as added. The CLIs left
  Add a provider, which is for APIs again.

## 0.1.83 (2026-11-23)

- **Guides for kinds of work**, so any model (the smallest too) knows how to do it: web, API, mobile,
  desktop, command-line tools, automation and scraping, long tasks, games, data, libraries,
  extensions, Docker/CI/deploying, databases, upgrades and refactors. Each is short and the same
  shape: when it's done, how to start, run and check it, its traps. Not sent up front: the model
  reads one with the new **guide** tool (its list says what each is for; the system prompt says to
  read the one that matches before building), and HeartCode adds the right one itself, once per
  conversation, with the first plan or change of a message whose words or project files show the
  kind (a game, `pubspec.yaml`, React in package.json…). Never for a question answered by looking.
  Editable on `/settings` → System prompt (guides).

## 0.1.82 (2026-11-23)

- **The coding CLIs in Add a provider show at once**: each one's version fills in as it's asked (a
  shimmer until then), not after the slowest. Installed ones come first, with a ✓; the rest have an
  **Install** button (or **Get it**, its page, when nothing here can install it), a spinner while
  installing, and **Failed · try again**.

## 0.1.81 (2026-11-23)

- A coding CLI's model shows "–" for its context on the Models page (it keeps its own; it showed 10M).

## 0.1.80 (2026-11-23)

- **Coding CLIs as providers**: Claude Code, Codex, opencode, Junie, Kilo Code, Cline, Antigravity,
  Kiro, GitHub Copilot, Cursor, CodeBuddy, Qwen Code, Qoder, Mistral Vibe and AlphaCode, from
  `/settings` → Providers → + Add a provider. Each shows whether it's installed (its version); one
  that isn't installs from there, its log shown as it goes. No key: it uses its own sign-in (the
  dialog says the command, e.g. `codex login`). Its models come from the CLI, and are tested and put
  in your list like any provider's. A message it answers is worked on by the CLI in your folder, with
  its own tools: its thinking, steps and answer show in HeartCode, its session goes on with the next
  message (and hears what another of your models said meanwhile), Esc stops it and everything it
  started. Your permission mode carries over: CLIs that can ask (Kilo, Cline, Copilot, Cursor, Qwen…)
  ask you through HeartCode's own dialog; the others can't ask, so their own modes hold them back
  (read-only; with "ask before commands", Claude Code accepts edits only and Codex works in its
  workspace sandbox; Junie works only on "do everything"). Anything else asked of
  one (a summary, a test) is a plain question in a scratch folder, with nothing it may change.

## 0.1.79 (2026-11-23)

- **Voice with Hex, whisper-cli or OpenAI only**: Automatic uses the Hex app when it's installed with
  its Labs › Transcribe files on (`hex labs on transcribe-files`; about 0.2 s a clip, your Hex
  dictation model), else whisper-cli and a model; OpenAI's API when you choose it (your OpenAI
  provider's key). Other providers' transcription APIs are gone. `/settings` → General → Voice input.

## 0.1.78 (2026-11-23)

- **Going back to a message queued while working** keeps the conversation before it on screen (it
  cut one message too many); queued messages are in ↑'s history and their lines line up.
- **Tabs don't undo each other's settings**: a save in one tab no longer writes its old values over
  what another tab changed (notifications, permissions, the queue…).
- **More notes out of the conversation**: what a rewind, `/resume`, `/tree` and a settings change say,
  the first-start questions and their answers, and a command's own question all show above the
  input instead (they were saved into the session too). A command that asks, then says one line,
  no longer opens a box to close.
- **`/update`** shows what changed and asks in one dialog (the question closed the notes before).
- **An MCP server that quits right away** no longer shows "HeartCode hit an error… EPIPE".
- **Voice**: Ctrl+C stops the recording like Esc, Esc also stops the last part's transcription, and
  a transcription that hangs is given up on after 30 s (the keyboard was held).
- **No terminal bell or popup with notifications off** (after a long task); over SSH the terminal's
  popup comes when you chose notifications.
- Closing a tab stops its MCP servers and takes its exit hooks off (a 4th tab printed a warning).

## 0.1.77 (2026-11-23)

- **A command run while a task works is yours**: its lists and questions (`/select_model`, Alt+W,
  `/settings`…) send no "waiting for you" notification, and what it says shows above the input
  for a moment, not in the conversation.
- **Ctrl+D while a task works** no longer closes the keyboard (it left HeartCode unusable, and a
  Ctrl+C after it left the terminal on HeartCode's screen); it says how to stop or quit.
- A key bound to a command (keybindings.json) runs it at once while a task works, as typing it does.
- `/help` says what Esc does while working, as it does now.

## 0.1.76 (2026-11-23)

- **A question gets its answer, not a review loop**: looking around to answer (`git log`, `ls`,
  `grep`) isn't work, so no "is every part done?" and no review. Asked "did you revert anything?",
  a model answered in seconds, then spent six minutes being sent back to earlier messages' work.
- **The review judges only your latest message**: earlier messages are background (it no longer asks
  for their work to be done again), an earlier message's plan isn't sent, and an answer to a
  question is judged as an answer (right, and as short as asked).

## 0.1.75 (2026-11-23)

- **No "waiting for an answer" notification for your own commands**: Esc Esc (going back to a
  message), `/select_model`, `/notifications` and the like open a list you're looking at; only a
  question the model asks while it works notifies you.

## 0.1.74 (2026-11-23)

- **Give up, Stalled and Tests wait show with one model too** (Models → List, above the search):
  they were hidden unless the list had two or more models, so a short Give up couldn't be changed.
  With one model they show with their names.

## 0.1.73 (2026-11-23)

- **The settings page loads again**: a help text in 0.1.72 broke its script (nothing showed).

## 0.1.72 (2026-11-23)

- **A command can't stop HeartCode** (macOS, Linux): `kill`, `pkill` and `killall` in the commands it
  runs (in nested sh, bash and zsh too) leave out HeartCode and the programs it runs in, and refuse
  "every process" (`kill -1`); everything else is stopped as asked. Freeing a port with
  `lsof -ti :9880 | xargs kill -9` killed HeartCode itself, as it had a connection to that port.
  The model is told to stop a server by its own PID, never by broad matches.
- **An error in HeartCode's own code no longer quits it**: it's said and logged, and it goes on.
- **Security**:
  - A folder's own HeartCode setup (`.heartcode/hooks.json`, `mcp.json`, `prompts/`) is used only
    once you say yes to it for that folder (asked again when those files change); a cloned repo's
    hooks no longer run at your first message. `-p` and editors (ACP) use it as before.
  - The model can't write `.heartcode/` or `.git/` files without asking, in any mode (their hooks
    run commands).
  - Files are never read or written through a link that points outside the project; search skips
    such links; installed skills don't keep links out of their folder.
  - Command output, files, pages and model text can't send escape sequences to your terminal
    (setting the clipboard, the title, links, cursor moves): colors only.
  - `web_fetch` doesn't reach the local network or a cloud machine's metadata address unless your
    message names that host (this computer's own servers still work), checked on every redirect.
  - Plan mode's "read-only" commands can't run a program (`git grep -O`, `git -c`, `--ext-diff`)
    or print the environment.
  - An MCP tool that says it only reads is asked about once a session.
  - The settings page is served to this machine only (over SSH: at the address you reached it
    at); a newer version's number can't inject HTML into it; custom headers aren't sent to
    another site on a redirect.
- **Tests wait no longer shortens Give up**: lowering how long the Test buttons wait (say to 7 s)
  pulled down how long real work waits for a model to start answering too. They're separate now.
- **Only messages in the conversation**: a command's one-line answer (`/cost`…), "settings page
  turned off", "a newer HeartCode is out", "this folder uses…" show above the input for a moment
  (any key clears them), not in the conversation.
- **Outages don't ruin track records**: no connection, a timeout, a server error or a rate limit isn't
  counted against a model, and a real failure counts once per request (it was every retry, so a
  minute offline marked every model unreliable for days).
- **Normal answers aren't taken for problems**: "Let me know if you want me to add tests", "I can't
  see any errors", "I couldn't find tests, so I added some" no longer send the task back or hand it to
  another model.
- **The answer after "is every part done?" is checked like any** (open plan steps, unchecked
  changes, the review), and the same answer again isn't printed twice.
- **The system prompt is built once a message** (and again when another model answers), not every
  step: a provider's cache of the conversation keeps working.
- **The system prompt says to call done** before the final answer (one round trip less per task);
  once said, done stands after a send-back.
- **Rankings match the right version**: `gpt-5` is no longer ranked as GPT-5.1, `qwen3` as Qwen3.5.
- **Lessons only from real failures** (a non-zero exit), on a client of their own, and none when
  there's nothing to learn.
- A skipped #1 model is said on screen; a failed review counts against the model that made the
  changes; a helper with no known job isn't one.
- **Settings page**: switching a provider off reaches the running session at once; renaming one
  keeps its helpers, tests and track record (and can't overwrite another); Automatic helpers are
  picked again after models.dev, provider changes and deletes; a hung tool test is a fail, and a
  model whose tool test failed gets no code or hard jobs; the setup dialog keeps only what you
  changed; Providers' models.dev button doesn't fetch rankings or mark helpers; the Automatic
  dialog tests what Test all tests, and doesn't reopen when none work; two HeartCodes keep each
  other's test results; the page follows track records, rankings and tests written elsewhere.
- **Prices** only from the provider itself or the model's maker (never just any provider's).
- **Guided mode** offers the missing step first after "finish" is held.
- Windows (CRLF) files keep their line endings on a fuzzy edit; a provider that sends an empty first
  chunk and then stalls is given up on in time; fewer file reads per step; the chat is saved every
  few seconds mid-task instead of every step.

## 0.1.71 (2026-11-23)

- **Each step is one line that says how it went**: `✓ Read src/app.js · 90 lines`, `✗ Read old.js ·
  not found`, `✓ Search "listen" · 12 matches in 4 files`, `✓ Run npm test · ok · 2s`, `✗ Run … · exit 1
  · 2s` (its error lines under it, in red), `⊘ … · declined`. The ● spins while it runs; no more "⎿"
  line under each step.
- **Steps of one kind in a row are one entry**: `✓ Read 8 files · 237 lines` with the names under it
  (the folder said once); searches, lists and fetches the same. A failed one stands on its own line.
- A search's step says what it looked for, not where.

## 0.1.70 (2026-11-23)

- **The model's thinking shows in full in the conversation**, as it comes, and stays there (no more
  two lines above the spinner; `Alt+O`, `/toggle_thinking` and `--hide-thinking` are gone).
- **The input box and status bar no longer vanish** after a task: readline wrote "clear to the end of
  the screen" straight to the terminal in full screen; it writes nothing there now.
- **Esc while it works means stop** (press it twice); it no longer pulls queued messages back or clears
  the box first. `↑` brings a queued message back.
- **Steps in words**: Read, Edit, Run, Search, Plan… instead of tool names, the model named only when
  it changes. A command shows its last lines of output, not just "exit 0".
- **Less on screen**: one spinner row (time and Esc beside it; "waiting for" only after 2 seconds), a
  one-line plan, one line per queued message, no tab bar with one tab, a one-line header (the key
  hints only before the first message), a one-row status bar that drops items to fit a narrow window.
- **A line says why the model answers again** (HeartCode asked whether every part is done), and every
  model takeover reads the same: `↻ llama takes over · qwen hit its rate limit`.
- **Plainer words**: "runs everything", "asks before changes", "no tools", "stopped"; no
  "checked at the first message"; the thinking effort only when you set one. Retries say which model
  failed and wrap instead of being cut.
- **No price for local models** (a local model showed another provider's price).
- **Commands that answer at once** show no spinner, and a one-line answer stays in the conversation.
- **The "/" menu** puts the commands you used last first, with short descriptions.
- **The notifications question** at the first start waits until a model is set up.

## 0.1.69 (2026-11-18)

- **Update model info and Test all are separate buttons again** (as in 0.1.67), instead of one
  Check models: each runs on its own, when you want it.
- **Update model info marks the helpers** (no Suggest helpers button any more): from the rankings and
  the tests, each model for what it's good at, added to the ones you picked. No test needed: a model
  good at something by its rankings is marked; one whose test failed isn't.
- **Test all goes one model at a time per provider** (the providers side by side): models named
  "auto" first, then "free", then the rest, each A to Z. Fewer "busy" refusals, and each test's time
  is the model's own.
- **No *Used* setting**: helpers are always taken best-ranked first (LMArena, with the track record),
  and the model sees your other models in that order.

## 0.1.68 (2026-11-16)

- **One button, Check models**: on *Models → List* it does what Update model info, Test all and
  Suggest helpers did, in one go: what each model can do and costs (models.dev), its rankings
  (LMArena), a short test of each, then helpers picked automatically from the ones that work.
  Filtered: *Check N* tests only those shown.
- **The model picks a helper knowing everything**: each of your other models comes with its places
  in the rankings ("coding #36 of 416"), how fast it answered its test, its price and its track
  record here, besides what it can do. Rankings are read again only when they change.
- Every commit to HeartCode bumps the patch version (a git hook in `.githooks/`, no packages).

## 0.1.67 (2026-11-16)

- **Helpers picked by job and speed**: the model says what kind of job it hands off (ui, code, hard,
  quick). With *Helpers: Automatic*, it goes to the fastest helper in its test that's good at that job;
  if it can't do it, the best-ranked of the others (with the track record) takes over. With *My picks*,
  the first one you picked for that job, in the *Used* order.
- **"Manual" is now "My picks"**: the helpers you switched on and what each is for; both modes
  explained on hover.

## 0.1.66 (2026-11-16)

- **"Done" said, not guessed** (in the terminal, not `-p`): when the model changed or ran something,
  it says it's finished with the `done` tool (what it checked, or that it waits for you) before it
  answers, shown as a `● done` line. One that stops without saying so gets the request back: is every
  part done and checked? No cap; it ends when it says done, answers again without doing anything, or Esc.
- **Notifications on this computer**: a sound (HeartCode's own heartbeat: rising when done, falling
  when it failed, twice when it waits for you) and/or a desktop notification (macOS, Windows, Linux
  with notify-send). Asked once at the first start; `/notifications` changes it any time; *Settings →
  Notifications* has each event on its own and *Try it*. Off unless you choose it.

## 0.1.65 (2026-11-16)

- **Loops caught even when broken up**: a model that keeps doing the same thing (three times) with
  other steps in between and nothing changed hands over to the next model, not only three in a row.
- **A stopped helper's work isn't lost**: when a helper fails or stalls, the next one is told what it
  found, did and changed, and goes on from there instead of starting over.
- **HeartCode's own files are off limits**: models can't write `.heartcode/sessions`, `outputs`,
  `worktrees` or `models.json`, and file lists don't show them.
- **Track record**: a guided-mode handover is counted against the model that handed over.
- **Logs page**: each kind shows how much space it takes, and hovering shows what its lines look like.

## 0.1.64 (2026-11-15)

- **Models added by name go to their provider, not the list**: on Providers, type one name or
  several separated by commas; click one to put it in the list.
- **Custom models stay under their provider** when they're taken off the list (also all at once);
  ✕ or *Forget them* still forgets them.
- **`--system-prompt` / `--system-prompt-file`** (with `-p`): another program's prompt instead of
  HeartCode's, and HeartCode's own workflow off (plan first, "not done" checks, reviews, memory); its
  tools, permissions and model fallback stay.
- **`--logs <kinds>`**: a run's logs set by whoever starts it (`none`, `all`, or a list), whatever the
  settings say.
- **Each model's track record**: tasks finished, handovers, reviews that said no and broken replies
  are remembered per model (`~/.heart/records.json`). Where HeartCode picks by ranking (the next model
  after a failure, a handover, helpers by score), a model that keeps doing well moves up and one that
  keeps failing moves down; one that failed most of its recent work doesn't start a message while
  another can. On by default; *Settings → Learn from each model's track record* turns it off. The
  Models list shows each model's record on hover, and *failing* beside one that fails most.
- **A much shorter system prompt** (about a third): the core rules only; the fuller guidance for
  finding the way, changing code, proving it works, research and parts on other models comes with the
  first tool result of that kind, once per conversation. The model list names five models (the agent
  tool's model "list" gives the rest), so hundreds of models no longer fill the prompt.
- **A failing test is fixed in the code it tests** (the test changes only when it's wrong, said why), and
  tools or language servers are installed into the project, never globally, and only when the task needs them.
- **A continued tab no longer changes the list's #1**: reopening tabs used to put back the model each
  tab had when it closed (the #1 of back then) as everyone's #1, and a later save wrote it into the
  list, a second time. Now only a tab's own /select_model choice comes back, for that tab; and the
  model list is never saved or read with a model twice.
- **Guided mode (models without tool calls) checks "done" too**: finishing after trying a change and
  changing nothing, or without running the change, is sent back (then the next model); with no model
  left, the answer says it isn't done instead of claiming it.
- **The review sees the page**: when HeartCode's browser check passes, a reviewer that can see images
  gets its screenshot, to judge what's on screen against the request and the answer.
- **Pages are checked headless**: the model is told to use HeartCode's browser check (screenshots to
  look at), never to open the user's browser or apps.
- **"Couldn't" in a condition isn't failure**: "without which the test could not pass" no longer
  counts as the model saying it's stuck.
- **Save list changes #1 from any window**: a folder's /select_model choice kept a settings page opened
  from that HeartCode from saving a new #1 (it looked saved, then came back); only a -m run keeps its
  model off everyone's #1 now.
- **Models list**: the # column counts 1, 2, 3… down the page whatever the sort; when the order shown
  isn't the one HeartCode uses, the button says *Save this order* and hovering a number shows its
  place in the list.
- **Ctrl+C asks before stopping**, like Esc: the first press asks, the second stops, one more quits.

## 0.1.63 (2026-11-10)

- **Time limits set for free models out of the box**: Give up 45 s, Stalled 60 s, Tests wait 60 s
  (never shorter than Give up), so Test all works without changing anything. Values already saved stay.
- **`heart models --all`** lists only the providers that are switched on.
- **README**: the setup as I do it, step by step (add every provider's models, Update model info,
  Test all, keep the ones that work, sort by coding, save), with what the time limits do; old
  screenshots taken out for new ones.

## 0.1.62 (2026-11-10)

- **"Done" is checked, not taken on trust**: a web page or game that was changed is opened in a real
  browser by HeartCode itself before "done" is accepted; errors, a blank page or a canvas that draws
  nothing send the model back with screenshots (a canvas showing one flat color now counts as
  broken). Saying "done" again without changing anything doesn't pass.
- **Better models take over**: a model that times out or errors, goes round in circles, says it's
  stuck or keeps failing the browser check hands the task to the best-ranked of your models
  (LMArena) not tried yet, not just the next in your list (often a much smaller one). Your #1 still
  starts every message. Helpers are picked best-ranked first by default (Used: by score).
- **Fixes don't lose earlier work**: the changes tool lists a file's earlier versions from every
  conversation in the project (versions, version: N). A changed file much smaller than an earlier
  version stops "done" until what was lost is checked, and the review checks that what earlier
  messages asked for still works. Rules: a fix keeps everything working; never rewrite a whole
  working file to fix part of it; judge by what's on screen, not values inside the program.
- **One agent or several**: a plan of several steps asks whether to work on it with several agents
  at once. With several, parts that stand alone run side by side, and a part no model is sure of
  (compare) is done by the two best-ranked models, each in a copy of the project; HeartCode checks
  both and another model picks the better one.
- **The screen stays tidy**: "waiting for" shows once; a plan shows 3 steps (Alt+L or /todos for all
  of it); thinking shows 2 lines (Alt+O for all); the same call made again shows once with ×N.
- **Works on Windows**: npm start installs from source (paths from file URLs were /C:/…); MCP
  servers, language servers and npm/npx (.cmd files) start through cmd.exe with proper quoting; a
  stopped command, server or background job takes its whole process tree with it; formatters and
  ffmpeg are found with their .exe/.cmd; voice records from the microphone (DirectShow); the model
  is told the shell its commands really run in.
- **Settings page**: Save list is always there and saves the list exactly as shown, keeping the
  sort and filters; Clear sort in one click; Suggest helpers only marks the suggestions (no
  filtering; the Helpers filter is gone); plain-language tooltips on the Models settings; Give up,
  Stalled and Tests wait can't contradict each other (Tests wait and Stalled ≥ Give up: the one you
  set stays, the other moves, and the page says why).

## 0.1.61 (2026-11-09)

- **No more hours of "not answering" after a connection dies**: requests go over HeartCode's own
  HTTP/1.1 client (node:http/https, no packages) instead of Node's built-in fetch. That one used
  HTTP/2, one connection for every request to a host; when it died without a word, every later
  request waited on it and none was sent (every model behind one proxy "didn't start answering"
  while the host answered at once). Now each request has its own socket, a stopped one takes it
  with it, and the next request goes through on a fresh connection.
- **Alt+B shows the running background commands**; `A` shows the stopped and finished ones too.

## 0.1.60 (2026-11-08)

- **Models say when they're stuck, and get help**: a todo step can be marked `stuck` with why; the
  1st time it's told to change approach, the 2nd another model gives a second opinion (a Big & hard
  helper first), the 3rd the next model takes over (not another version of the same one, nor one
  given up on already). An answer that says it didn't manage counts the same; with no model left,
  it says plainly what blocks it. Headless: `stuck` events, `why` on todos.
- **No giving up without trying**: "I can't browse / run…" before any tool is used gets a reminder
  of its tools, then the next model. An answer repeated after "not done" or a review's no hands the
  task over. The review now also checks tasks that changed no files but ran commands or a browser.
- **Helpers see what they're asked about**: an image named in a helper's job is attached, so a model
  that can see takes it; a helper that can't see gets its screenshots described by one that can.
  The same tool failing three times in a row: told to stop and find out why.
- **Learns from struggles**: what blocked a task (from how it ended and the review, not from the
  model's excuses) or what got it unstuck is saved as a lesson; a failed task's lesson is what to
  check first next time.
- **Settings, Models page**: helper jobs and narrow columns are icons (names on hover), rankings show
  the place only, and the table fits the screen on a desktop and a 1280px laptop; the controls in
  three rows with icons (the list's actions by the title; fail-over and helper settings; filters).
  Helpers: **Automatic / Manual**, used in list order, by provider or **by score** (best ranked
  first). A phone gets a dismissible "works best on a desktop".
- **No more you/your**: the settings page and the CLI use plain labels ("Models", "List").
- **Settings load fast**: model profiles, models.dev lookups and the saved model lists are kept in
  memory (read again when their files change) and warmed in the background: the Providers page with
  2,895 models is ready in about a third of a second (was several seconds).
- **Model lists**: a provider that answers with a bare list (Typhoon) is read; loading a list waits
  up to a minute.

## 0.1.59 (2026-11-07)

- **You see which model does what**: every step names its model (`● web_fetch … · model`), each
  helper at work has a line with its model, and a plan step handed to a helper says who has it.
- **Headless says everything the screen shows**: `stream-json` adds `system` lines for the plan
  (`todos`, with `by`), helpers (`helper`), reviews, model switches, retries, warnings and what it's
  doing now (`status`, a running command's output too); tool results carry their `model`; every
  reply and the result have a `stop_reason`. SKILL.md lists them.
- **Cut-off replies aren't taken as finished**: a reply stopped by its provider's output limit, or a
  stream that ends without `[DONE]` (its last line is no longer lost), is continued where it
  stopped; the answer is always sent whole as a reply of its own.
- **A spinner where the work is**: the running step's ● spins, and while it waits on the model a
  line at the end of the conversation says so (the status at the bottom stays).
- **Queued messages can be changed or dropped**: Esc (or ↑) takes them back into the box without
  stopping the work; Esc twice stops it. Shift+Enter adds a new line while it works too.
- **Alt+O sends nothing**: it no longer queues `/toggle_thinking`; after an answer it opens that
  reply's thinking in a box.
- **No more flicker or broken screens**: a question no longer flickers (only what changed is drawn,
  shown at once where the terminal can); resizing the terminal keeps the input box and status bar;
  a plan that grows prints only what changed.
- **Installed from a clone, /update works**: `npm start` installs a copy in npm's global folder, as
  `npm install -g heartcode` does, so `/update` replaces it there.
- **Says what it does**: an audit of every hint, prompt, settings text and doc against the code.
  Fixed on the way: `--save -m` saves the model, `--provider` picks a model alone, `-m` runs a
  model of a switched-off provider, `--allowedTools WebFetch/WebSearch` work, guided mode's
  `--max-turns` is an error, `HEART_LOG=off` stops request logs too, `heart page` with a missing
  file says so, `list_files` takes `path` and `filter` together, project prompts reach the tool
  descriptions at once, reviews see browser and helper checks, settings changes reach every tab.

## 0.1.58 (2026-11-07)

- **Helpers you pick**: on Your models, a Helper column: a switch (can #1 start this model for a part
  of a task?) and four pills for what it's good at: UI & visuals, Code & logic, Big & hard, Quick &
  cheap (hover one: what it covers, and what a click does). A click saves at once; #1 is told only
  your helpers and what each is good at, and a job with no model named goes to the first helper.
  Reviews go to the Code & logic ones first. None picked: everything works as before.
- **Suggest helpers**: every model that answered its test (#1 too, also ones without tool calls),
  each with what it's good at: the top half of LMArena's web-app or coding ranking, thinking with a
  big context or a place in its new agent and hardest-prompts rankings, a fast test. Shown dashed,
  taken all at once or one by one. Not tested yet: a dialog offers Test all first, saying how many
  of your models may charge for it.
- **Picked for you**: Helpers in the list's settings: HeartCode picks them, again after Update model
  info, a test run or a new order; a click on a pill makes them yours again.
- **Helpers picked in your order or by provider**: beside Order providers; your list stays as it is.
- A Helpers filter; Save order is now Save list.

## 0.1.57 (2026-11-06)

- **The `/settings` link can be copied over SSH**: while the page is on, the mouse is the terminal's,
  so you select the link and copy it as usual (some terminals, like macOS Terminal, drop the copy
  HeartCode sends through them). The link is shorter and stays on one row at 80 columns, uses the
  address you reached the machine at, and no browser is started on the remote machine. Copies sent
  through the terminal now say "if your terminal allows it".
- **Turning the page off closes it**: no second box to close; Enter, Esc or Ctrl+C turn it off.

## 0.1.56 (2026-11-05)

- **Questions as tabs**: several questions come in one dialog, a tab each; go back and forth with
  ←/→ or Tab, and send all answers from the Send tab, which lists each question and its answer.
  "Something else" is typed right in the row (kept when you switch tabs); a timer line shows when
  the recommended answer will be taken; afterwards each question is shown with its answer.
- **The plan stays in sight**: while working, the todo list is pinned under the spinner; updates
  print only what changed. Each running helper gets its own line, named by its job.
- **Clearer while it works**: one clock ("waiting for m1", then "Ns in all"); a running command's
  latest line shows in the spinner, then `exit N · M lines`, and a failed one shows its error line;
  refusals and retries say why; "↻ … rate-limited (429) → …" says why the model changed; the
  review comes before the final answer, so the answer is last.
- **Dialogs**: Shift+Tab never changes the mode inside one; typing doesn't vanish into hidden
  filters; "what to do instead" is typed in the permission dialog; on small terminals dialogs are
  90% wide and keep their timer and keys, with "↑/↓ n more".
- **Text**: words wrap whole with indented continuation lines, hint lines wrap instead of being
  cut, Markdown tables line up, code blocks get a `│` gutter and quotes a `▎`; the light theme is
  readable on a dark terminal.
- **Input and the rest**: Esc puts queued messages back into the input; a draft cleared with
  Esc Esc is in ↑ history; empty Enter adds nothing; the header keeps the project folder's name;
  the context size is right after resuming; tokens/s resets on clear; the setup help shows on first
  run; a task over 10 seconds rings the bell, notifies the desktop and sets the terminal title;
  `/help`, Alt+B, `/select_model`, `/context` and Alt+O ("Thinking") tidied.

## 0.1.55 (2026-11-05)

- **Helpers never ask you anything**: a helper's question no longer pops up as your dialog (in
  tool and guided mode); it decides and says what it assumed, and the main model asks if needed.
  Helpers can't start helpers, get the "not done yet" checks, write only their own files (patches
  through commands too), and their changes go to the review.
- **Plan mode only reads**: commands like `ls & node x`, a line break, `git diff --output`,
  `find -fprint` or `rg --pre` aren't taken as reading; MCP tools that may change something are
  refused; an unknown language server isn't started; "don't ask again" keeps plan mode on;
  Shift+Tab out of plan goes back to the mode before it.
- **Headless and editors**: no crash when the theme or mouse setting changes; another session's
  permission change doesn't change theirs; told to decide instead of asking; `/skill:name` works;
  editors use the project's prompt overrides; a helper's thinking isn't shown as the agent's.
- **Models**: a stated rate or size limit moves on to the next model (it crashed); guided and
  tool-calling turns see each other's conversation; a move to a model without tool calls mid-message
  goes on in guided mode; a Gemini chat resumed or forked onto another provider isn't refused;
  auto-compact off stays off after a move; a resumed chat doesn't keep the last one's token count.
- **Guided mode**: your hooks and allowed tools apply, steps show in stream-json and editors,
  memory notes after a task, no endless "Apply this change?" after a no.
- **Full screen**: the 30-second pick waits while its tab is in the background, and a question waits
  for dictation to end; piped input doesn't answer questions; ticked options are kept; no full
  screen on `TERM=dumb`.
- **After a review says no**, the answer is written to you (what was made, how to use it), not as a
  reply to the reviewer.
- `--resume <id>` from another folder runs in that session's project, so /rewind can't touch the
  wrong folder.

## 0.1.54 (2026-11-04)

- **Questions always come with a recommended answer**: ask_user needs options, the first one marked
  "recommended"; nobody answers within 30 seconds (each key starts the wait again) and it's taken,
  shown as such, and the model is told it was. A model that types its questions as text instead is
  sent back once to ask them in the dialog.
- **Fewer, shorter prompts** (128 → 101), written for small models: variants of one message merged
  (hooks, "not done yet", output shortened, repeats, bad replies…), every rule kept, about a quarter
  less sent with each request. A plan made without looking anything up is asked once whether it uses
  something to read the current docs for. "Plan first" says plainly that nothing was written. The
  reviewer is told when a long change is shortened, so it no longer calls a whole file truncated.
- **Guided mode no longer loops**: a tiny model that kept picking "read" after the work was done
  now finishes (the menu doesn't offer a step that just repeated with nothing new).
- **Alt, never Ctrl**: Alt+O shows all of the thinking (was Ctrl+O), Alt+A / Alt+N tick all / none in
  a multi-select; the Ctrl+PgUp/PgDn/Home/End alternatives are gone. Only Ctrl+C and Ctrl+D remain.
- **MCP servers**: added from the command alone (the name comes from it), and each flag is a pill
  to tick on and off in the list.
- **System prompt page redesigned** like the Skills page: kinds to switch between (System, Tools,
  Notes & replies, Guided mode, Summaries, Tests), search, "Changed by you", readable names, and
  labelled parts (what it is, placeholders to click in, the prompt). On phones, the lists of the
  prompts, skills and files pages no longer push the editor off the screen.
- **README**: easier to read, what happens when you ask it to make something, and a recommended
  step: the design skill, Chrome DevTools MCP and computer use MCP, with why and how.

## 0.1.53 (2026-11-04)

- **Your models, in your order, and nothing picks for you**: #1 answers, the next one in your list
  when it fails; #1 can hand a part to your other models, the first in your order that can do it (one
  that sees, for an image). Gone: the orchestrator (the Your order / Orchestrator switch,
  `--model-choice`, its handoff checks and the "never tested" dialog), the skills tests and the
  orchestrator scenes, each model's job record, and models left out as "not used". Helpers, image
  describers, reviewers and guided mode all go by your order.
- **Test stays**: Test all, Test on a row and on the ones selected, the Works? column (sort by it:
  fastest first), the result filter, the Request viewer, Tests wait. While it runs, the top of the page
  stays three lines: the list's settings, the filters with Test all and Save order, then "Testing 56
  models ✓ 9 work · ✗ 0 don't … 9 of 56 · Stop".
- **LMArena's ranks, to sort by**: Update model info gets models.dev and LMArena's public rankings
  together; Coding, Web apps and Vision show each model's score and place. They never choose a model.
- **Your models page tidier**: the list's settings in one row (If one fails, Give up after, Stalled
  after, Tests wait, New message to), the filters as one row with them; Tools, Thinking, Images and
  Free as pill toggles; the table sized to its columns.
- **No built-in skills or MCP servers**: HeartCode comes with none; add or install the ones you want.
  The design guides moved to their own repo (`/install_skill p32929/p32929_design_skill`). If you used
  the built-in `computer-use` or `chrome-devtools` server, add it in /settings → MCP servers.
- **Skills in the Agent Skills format**: a skill's `metadata:` block is read (HeartCode's own fields
  there: `heartcode-use`, `heartcode-load`); `load` brings a folder skill's files with it; the skill
  tool reads a skill's own files (`file`); an always-on skill brings its files too, and its guides can
  be read.
- **Skills page rewritten**: your skills listed on the left, the one chosen on the right (who uses it,
  where it lives, its files, the prompt); install in one line. Saving a one-file skill no longer makes a
  second copy in a folder, and renaming a folder skill moves it with its files instead of losing them.
- **Page checks look at more**: `heartcode page` fails text too faint to read (WCAG contrast), content
  hidden when the page loads (shown only on scroll), icons that don't draw, and sideways scrolling on a
  phone, saying which.
- A helper that keeps making the same call over and over ends, and the job goes to your next model,
  instead of going round until Esc.

## 0.1.52 (2026-11-04)

- **Sessions live with the project**: a new conversation is saved in the folder you opened, in
  `.heartcode/sessions/` (which ignores itself in git: conversations can hold secrets), not in
  `~/.heart/sessions`. A worktree's go to its main project, so removing the worktree keeps them.
  Older sessions in `~/.heart/sessions` still show in /resume and move into their project when next
  saved. `--resume <id>` and an editor's session/load still find one from any folder (an index in
  `~/.heart/sessions.json`); a folder that can't be written falls back to `~/.heart/sessions`.
  Resetting everything (`~/.heart`) no longer deletes your projects' sessions.
- **Design guides, rewritten** (`skills/design/`): the old one-file design skill is gone, replaced by
  short, sourced guides (shadcn/ui, GOV.UK, Nielsen Norman Group, WAI-ARIA, WCAG, MDN Baseline): one
  set of general rules (full width, spacing, type, the theme's tokens, states, accessibility, modern
  practice: native `<dialog>`, `popover`, container queries, `dvh`, safe areas, `:user-invalid`, undo
  over "are you sure?", each tagged by how widely it works) and 17 component guides (button,
  typography, field, select, choice, card, badge, alert, toast, dialog, sheet and bottom sheet,
  dropdown menu, tooltip, tabs, table, sidebar, date picker). Each is a Markdown file for the model and
  an HTML page showing the same rules, in one theme (`theme.css`: DM Sans, Geist Mono, a 1rem radius,
  light and dark). Not loaded by models yet: the skill's entry point comes next.

## 0.1.51 (2026-11-04)

- **Models that think now show it**: many (gemma4, Qwen on Groq, Gemini) think only when asked, and
  HeartCode didn't ask unless you'd set an effort; now a model that can think is asked for low effort
  by default (your setting wins), and Gemini's thinking is asked for and taken out of its answer.
- **Thinking, two lines at a time**: while a model thinks, its last two lines show live above the
  spinner; after its reply, those two lines stay above it under "thought for …", so you see what it
  thought and what it answered. Ctrl+O shows all of it as it comes (what came before too), and again
  goes back; once it's over, Ctrl+O shows the whole thought it just had. A helper's thinking (the work an orchestrator
  hands out) shows as it comes too, not only when its reply ends (unless several helpers reply at
  once).
- "↻ … answered" (another model in your list answered) is on a line of its own under the reply, no
  longer glued to its last line.
- **Headless: replies as they come**: `heart -p --output-format stream-json --include-partial-messages`
  now streams each reply's thinking and text as Claude Code does (`stream_event` lines with
  `thinking_delta` and `text_delta`), before its whole `assistant` line (which, as before, has the
  thinking in a `thinking` block).

- **Smoother scrolling**: a trackpad or a fast-spun wheel moves the conversation a line per step (a
  single notch still three), the screen is drawn at most once a frame however many scroll events
  come, and only the rows that changed are written.
- **The mouse wheel scrolls only the conversation again**: HeartCode takes the mouse by default, so
  the tabs, the input and the status bar stay put while you scroll (with the terminal's own mouse,
  its wheel scrolled the whole screen). Dragging selects and copies; over SSH the copy goes to the
  computer you're at (through the terminal), not the remote one. Option+drag (Shift+drag elsewhere)
  is still the terminal's own selection, and "HeartCode takes the mouse" in /settings → General
  gives the mouse back to the terminal (at once, in an open HeartCode too).

- **Every test prompt is in one place, as Markdown**: prompts/tests.md holds what Test asks your
  models: the "does it answer" message, the tool check, the four skill jobs and the six orchestrator
  scenes. They're on the settings page's System prompt page, in their own group (Tests) right under
  the system prompts, to read, change and reset like any other prompt; each one's note says what
  its scoring relies on (a name or id the check looks for). A change is used by the next Test, also
  on a settings page started on its own (heart settings).

## 0.1.50 (2026-11-04)

- **Asks before an untested orchestrator starts**: with an orchestrator whose models were never
  tested together, the first message waits for a choice: open the settings page and run Test (the
  message goes when the page is turned off), use your order instead, or send it anyway (not asked
  again that session). Esc leaves it unsent.
- **Test is much faster**: each model's skill jobs run at once, every orchestrator's scenes run at
  once, and the skills and the orchestrators are tested side by side, with at most 4 requests at a
  time per provider (so a free tier isn't flooded); the first step tests 4 models at a time per
  provider. All 56 models of a real list: about 8 minutes; five models: under 2. The dialog shows
  the time, and what's running (a job waiting its turn shows as waiting, not running).
- **Orchestrators are ranked by scenes passed** (one that never answers no longer ranks above one
  that passed 5 of 6), and a Test where some didn't answer still puts the others in order, best
  first, with those after them.
- **Dialogs close once they're done**: "Open settings and run Test" opens the page straight into the
  Test, already running; when it's done, HeartCode's dialog closes by itself ("done"), your message
  goes, and the page stays open with the results. Turned off before that (Esc), the question isn't
  asked again: the message goes, with a line saying the models aren't tested yet. Switching to your
  order on the page ends it too.
- **HeartCode decides which of your models can be used**: you choose any models (and as many
  orchestrators as you like); a model that can't work is left out for now, and Your models tags it
  "not used" with why: its key or name refused (401, 403, 404, until it's tested again), a limit
  smaller than its first request (its window, or a per-minute cap its provider states, like Groq's
  2,000 tokens a minute, now kept when a provider says so), or an orchestrator that failed every
  scene of the last Test.
- **A model that goes silent, or says a request is too large, isn't tried again** as a helper: the
  orchestrator hands the job on at once (it used to wait up to 150 s three times).
- **A handoff's check asks like any command**: plan mode, a command reaching outside the project and
  your permission setting apply ("Run the check …?"); a page check only opens a page.
- **Page checks, sturdier**: every step has a time limit, so a page stuck in a loop fails ("stuck in a
  loop") instead of hanging, and Esc stops a check at once (not counted against the model). A
  computer too slow to draw a 3D page is told apart from a stuck one (screenshots left out, the rest
  checked). A folder means its index.html; odd paths ("50%off.png") no longer crash HeartCode; the
  browser and its temp folder are always cleaned up.
- **No browser? HeartCode fetches one**: Google's headless browser for testing (about 100 MB, once,
  into ~/.heart/browser), so page checks work on a server or Linux box without Chrome (Ubuntu's
  AppArmor refusal handled).
- **Test, sturdier**: one that fails says so (never "Tested"); one with no models left to hand work to
  is refused at the start; a stopped skills step isn't counted as scored; a provider removed
  meanwhile, or Test all pressed between steps, no longer leaves two runs going.
- **Skills tests run the model's code locked down** (Node's permission model: its own folder only, no
  writing, no other programs) and without freezing the settings page.
- `heartcode page` screenshots are kept out of git (their own .gitignore); workers clean up the
  scratch files they made, and the review looks for leftovers (not tools' caches).
- `heartcode page fix the footer` is a prompt again (only a file or URL after "page" is a page check).
- The model table stays pinned while you scroll in a narrow window (only a phone lets it scroll away);
  "More columns" sits clear of the rows' buttons.
- **Needs Node.js 22 or newer** (page checks use its built-in WebSocket).
- **The table shows it scrolls sideways**: when there are more columns than fit, that side fades out
  and a small "‹ More columns ›" stays in view at the bottom; click it (or Shift + scroll, or swipe).

## 0.1.49 (2026-11-04)

- **Your models, simpler**: how a model is picked is a switch at the top, **Your order** or
  **Orchestrator**, with one line on what it means, and only the settings for that one under it
  ("New message to" only with your order; "If an orchestrator fails" with one).
- **One Test with an orchestrator**: one click checks the whole team, step by step, live in one
  dialog: does each model answer, the skills of the ones that do the work (scored this week: kept),
  then each orchestrator handing them work in a few short scenes (put in order, the best first).
  It runs on the server (close the page, it goes on), and each step says what it came to. With
  your order, Test all (does each answer) is all there is. The selection bar's Test does the same
  for the models selected.
- **HeartCode says when the team was never tested**: with an orchestrator, the first message of a
  session says to run Test in /settings (or use your order) until it's been run once.
- The sidebar names your first two orchestrators and how many more.

## 0.1.48 (2026-11-04)

- **Work is checked, not taken on trust**: each job the orchestrator hands out carries a check that
  HeartCode runs itself when the model is done: a command that must pass (the tests, the program),
  or `page <file>`: the page opened in a real headless browser (Chrome, Chromium or Edge, found on
  your computer; without one, a static check that its files are there and its scripts parse). It
  fails on errors, a blank page, or a click or key that breaks it. A failed check goes back to the
  orchestrator with the output; the work stays, and the fix goes to the next model.
- **`heartcode page <file|url>`**: the same check from your shell (exit 0 when it passes), with
  desktop and phone screenshots in `.heartcode/page-shots/`. Workers run it on their own page before
  they report.
- **The orchestrator learns from what happened**: every handoff goes into the model's record
  (`~/.heart/model-stats.json`: check passed or failed, no answer, how long), and the orchestrator
  sees each model's recent record and the past jobs most like the one in hand. Models with something
  to show for themselves are listed first. A model much slower than your others is marked SLOW. Out
  of quota doesn't count against a model.
- **Test skills** (Your models, and for selected rows): four small real jobs per model, each scored
  by HeartCode, never by another model: a function against hidden tests, a small web app used in a
  real browser on a desktop and a phone, a picture with known shapes to find and count, and a bug to
  fix with HeartCode's own tools. Live in a dialog; each answer may take Tests wait × 6.
- **Skills and Jobs columns** on Your models: the Test skills scores as coloured chips, and the record
  of real jobs (click to clear it), both sortable.
- **Test orchestrators** wants a check on the jobs that make something.
- **A built-in `design` skill**, loaded by the model before building an interface or a game: settle
  the direction first, the five states of every screen, a small system of type, colour and space,
  the defaults to refuse, games and 3D, and looking at the rendered page before calling it done.
  From ideas in Impeccable (Apache-2.0), AI Web Design and User Flow Specs (MIT), written anew.

## 0.1.47 (2026-11-04)

- **Add to orchestrators / Remove from orchestrators** in place of Mark as orchestrators: add the
  selected models after the ones you have (none twice), or take them out; the rest keep their order.
- **Test orchestrators, plainer**: one button beside Test all opens a dialog with a table, one row
  per orchestrator and a column per scene (Hello, Small job, Big job, After a failure, Reports
  back): ✓, ✗, the seconds it's been waiting, or ⏱ for no answer in time. What went wrong is one
  line per orchestrator. Start / Test again is in the dialog, and closing it doesn't stop the test.
- **Each scene waits as long as Tests wait**, like the other model tests, not two minutes.
- **Your models, less cluttered**: a one-line intro, no list of orchestrator names above the table
  (the table's orchestrator #1, #2… tags show them).

## 0.1.46 (2026-11-04)

- **The orchestrator chooses the model, sized to the job**: it always names the model (no silent
  default to your #1), the smallest that will do the job well (a folder listing to a small model, a
  real program to a strong one). When that model fails or is out of quota, it hears why and picks
  another, instead of HeartCode going down your list to a big one. A model out of quota is refused
  without a request, and `provider/model` or a short name (`gemini-3.5-flash` for
  `models/gemini-3.5-flash`) works in a handoff.
- **One handoff at a time**: an orchestrator's handoffs run one after another, so the same job sent
  twice finds the work done instead of overwriting it. A handoff with no prompt says exactly what's
  missing.
- **Test orchestrators** (Your models): each orchestrator gets the same 5 short scenes (a hello, a
  small job, a big job, another model after a failure, reporting finished work), checked on what it
  does. A dialog shows it live: each scene's ✓ or ✗, what the model did, what it's waiting on. Then
  they're put in order, the most passed first; Results shows the last run again. The table tags
  them orchestrator #1, #2…, and their own order now decides which answers first.
- **Test all** names the models being tested now, not only their providers.

## 0.1.45 (2026-11-03)

- **Rate limits hand the work on**: a helper whose model answers 429 goes to your next model at
  once, instead of waiting a minute and asking the same one again (and again). When the provider
  says its quota is out for longer than a minute (Gemini: "retry in 13 hours"), HeartCode doesn't
  wait at all, remembers it until then, tries that model last, and tells the orchestrator it's out
  of quota so it picks another.

## 0.1.44 (2026-11-03)

- **Orchestrators first**: with Pick on "an orchestrator hands it out", the model shown (status bar,
  headless `init`) is the first orchestrator, the one that answers first. With several, they go in
  your list's order. Your models lists them at the top. Changing Pick or the orchestrators reaches a
  running HeartCode at once.
- **Tooltips at once**: every tooltip on the settings page shows the moment you point at it (or tab
  to it), in the page's own style, not the browser's slow one. A **?** beside Mark as orchestrator(s)
  says what it does.
- A headless run that started on another provider's model named the wrong provider in its `init` line.

## 0.1.43 (2026-11-03)

- **An orchestrator in place of best fit**: with Pick on "an orchestrator hands it out", each
  message starts on a model you mark as an orchestrator (a quick, cheap one is enough). It answers
  at once, streaming, when it can ("hi" needs no other model), and otherwise hands the work to
  whichever of your other models it thinks suits it best. It sees what each one can do and its places in LMArena's
  rankings. It only hands work out: its only tools are handing off and asking you. On Your models,
  select models and press Mark as orchestrator(s); click a model's "orchestrator ✕" tag to unmark it.
  None marked: your first model that calls tools. The extra request per message that named a task's
  skills is gone, and nothing assumes a task is about code.

## 0.1.42 (2026-11-03)

- **Your "no, do this instead" reaches the model as you**: what you type when you decline a command,
  an edit or a call goes to the model as your own message, not inside the tool's result (where small
  models read it as the tool failing and tried again).
- **The conversation's size counted honestly**: tokens estimated the way tokenizers split text, so
  code, CSS, JSON and SVG count for what they are (a flat estimate was up to 2× low on them: a request
  thought to fit was refused, and compacting never started); a ratio learned on prose never makes it
  smaller than characters ÷ 4, and what's new since the server's last count is never discounted.
- **The provider's prompt cache kept**: a file read again no longer rewrites its older copy in the
  middle of the conversation at once (every such change makes the provider process everything after
  it again: minutes on a local model, full price on a paid one); older copies go together with the
  old results, or when it's nearly full.
- **Checks what uses a change**: before saying done, the model reads its whole change and updates
  what uses it (the callers of a function, what reads a renamed value). In our test a 14B model
  updated both callers 2 of 2 times, against 0 of 2 before. The new `changes` tool shows the model
  its own diff for the message (or the conversation), with or without git.
- **Tool messages that can't be misread**: search tells a path that doesn't exist, a pattern no file
  fits and an invalid regular expression apart from "no matches" (with how many files it searched),
  and takes a pattern as its path (`src/*.css`); shortened output says it's shortened to fit, not an
  error.
- **Findings saved before compacting**: the model working on the task writes down what it has found
  just before the conversation is summarized, and the summary starts with it, so it doesn't read the
  same files again after every compaction.
- **`--temp` keeps nothing**: besides `~/.heart`, the project's `.heartcode/` (research pages, notes)
  is untouched (read from a copy), logs go with the throwaway folder, and skills or MCP servers saved
  in a `--temp` run don't reach the project.
- **The update check at every start**, not once a day: a new version shows on the next launch.
- **Thanks** in the README to Reika, OpenCode, Cline, OpenClaw and Pi.

## 0.1.41 (2026-11-03)

- **Model scores on Your models**: Coding, Web apps and Vision show each model's LMArena score with
  its place (`1478 #60`; hover for the votes); green is the top tenth. The page opens fast again
  with thousands of models (each name matched once, not once per ranking entry).
- **Your models in three rows**: the title with Order providers and Update model info (models.dev
  and the scores in one click); the settings on one line with short names (Pick, If one fails, Give
  up after, New message to, Tests wait); search, filters, the count, Clear, Test all and Save order
  on one line. The sort shows in the column heads.
- **Best fit said plainly**: with Pick on "the best for each task", the page and the sidebar say
  each message goes to the models that score best for it (not "HeartCode uses #1"), and Order
  providers is off, with why on hover.
- **The list holds still while models are tested** (or Update model info runs): filters, sorting,
  the settings, dragging and each row's changes wait; Stop and Request still work.
- **Settings from another device**: the link shows your machine's network address
  (`http://192.168.1.108:43135/?t=…`) and the page answers there; only with its key, and only to
  this machine's addresses.
- **Slash commands leave nothing behind**: a command shows a toast for a few seconds; what it shows
  opens in a dialog, and nothing stays in the conversation.
- **/import asks before a duplicate**: one you already have (same name, same text, or the same MCP
  server under another name) is marked, and added only if you say so, under a new name.
- **Removed**: /test_model and `heart probe` (models.dev says what a model can do), and the
  settings only those tests could switch on.

## 0.1.40 (2026-11-03)

- **A smaller, general system prompt** (about 6,700 tokens to start a task, from 13,000+): its rules
  in working order (ask what they want → research and plan → find your way → write code → install
  tools → prove it works, then stop → keep going → how to answer), the discipline skill merged into
  them (no separate copy), nothing about one kind of project: a check is "the way the person will use
  it", for a page, a script or a server alike. Gone: the web UI guide, the reminder on every
  message, the automatic page review with screenshots, and asking models what they're good at
  (best fit's rankings do that). Your other models in a short list; an MCP server's own
  instructions sent once, the first time its tool is used.
- **Your terminal's mouse**: HeartCode no longer takes the mouse, so text is selected and copied the
  terminal's own way, over SSH too (to the computer you connect from). `"mouse": true` in config.json
  brings back the wheel scrolling the conversation and drag to copy.
- **A model that doesn't start answering** within the time allowed: a helper, the image describer or
  the reviewer goes to your next model at once, not after three more waits.
- **Gemini, then another model**: Gemini's tool-call signature goes back to Gemini only; Mistral and
  others refused the request with it (422).
- **/update's changelog** wrapped at words, not mid-word, and a list item's lines joined.
- Lessons learned from a fixed mistake are tagged by the tool that failed (npm, python3, cargo…).

## 0.1.39 (2026-11-03)

- **Best fit picks by public rankings**, not by a model's opinion of models: for each new message,
  one short request names the skills the task needs (web pages, code, images, long inputs…), and
  your models are ranked by their places in LMArena's rankings of those skills (people comparing
  two models' answers, per skill). The best becomes the lead, the next take over when it fails; the
  code review and the page review go to the best-ranked others (not the lead). Models the rankings
  don't know come after, in your order. The rankings are fetched once a week into
  ~/.heart/rankings.json, and only in best fit: with "your order", your list is followed as it is.
- **Your models shows each model's ranks**: Coding, Web apps and Vision columns (its place in
  LMArena's ranking; the top tenth in green), sortable like the others, with Get rankings /
  Refresh rankings above the list.
- **Gemini 3.x works with tools**: the thought signature Gemini sends with each tool call is kept
  and sent back, so its second step is no longer refused (400 "missing a thought_signature").

## 0.1.38 (2026-11-02)

- **Asks what you want before building**: the questions whose answers change the result (what it's
  for, looks, testing, robustness, scope), in rounds, each with a recommended answer; again for a
  new message that leaves things open. The answers are kept with the conversation and steer the
  checks and reviews: a demo isn't sent back for polish or tests nobody asked for. The UI guide and
  the page review only go for looks when looks were asked for. When it made something that runs, it
  ends with how to run it.
- **The discipline skill**, built in and always on (from Karpathy's guidelines, Grill Me,
  Superpowers, Ponytail and Caveman): think first, ask in rounds, root cause first, done-when and
  non-goals, the least code that works, surgical changes, test first when tests are wanted, evidence
  before claims, stop when proven, answers kept short. Skills with `use: always` go in every message;
  Make my own copy on the settings page to change it or turn it off.
- **Your models, by strength**: what each model is good and weak at is learned once (a web search,
  kept in model-strengths.json for every project) and shown to the model with your test results.
  The plan's parts can go to other models at the same time (parallel, model, files), each helper
  changing only its own files. **Best fit** (Your models → HeartCode picks the model by): for each
  new message the models that suit it best do the work, review it and check pages; your order breaks
  ties. `--model-choice order|fit` for one run.
- **Nothing hangs**: every command can carry on in the background, the model choosing how long to
  wait and checking back; processes a command leaves running (`server &`) are kept as background
  commands instead of killed. A reply must start within 60 seconds (Your models: A reply must start
  within), then the next model answers; reviews, picks and summaries are streamed too, so a silent
  model is given up on.
- **Nothing lost**: the conversation is saved after every step, so a crash or kill mid-task loses
  nothing and "continue" picks it up; the answers to its questions and folders named earlier come
  back too.
- **Logs, kind by kind**: requests, tools & commands, model choices, the agent's decisions, errors,
  the conversation, debug, each switched on by itself (all off by default), a file per kind per run;
  read on the settings page by run, searched and live.
- **Updates**: a newer HeartCode is shown at start and in the status bar (asked of npm once a day);
  `/update` shows what changed and installs it the way you installed HeartCode (a git checkout:
  git pull). Check for updates on General.
- Reads folders your message names (read only, outside the project); MCP arguments mended from the
  tool's schema (a missing page id, msgId for msgid, a value for a list…); page syntax errors with
  their line; "enough checks" after five with nothing changed; a nudge at the third change to the
  same spot; plan-first holds back the whole reply.
- Scrolled up, the conversation stays where you're reading while the answer comes in;
  Alt+Shift+↑/↓ (or Ctrl+Home/End) to its top and bottom.

## 0.1.37 (2026-11-02)

- Settings page, Your models: filters (search, provider, test result with counts, context, tools,
  thinking, images, free) that combine and are kept. Filtered, **Use these N** makes the models shown
  the only ones HeartCode uses, in the order shown (asked first; the others stay under Providers);
  Test N shown tests just them; dragging works while filtered. The page laid out in full-width rows:
  the list's settings in three cells, filters on one line, what's shown and the list's actions on
  one line, the column names (or the selection's actions) sticky above aligned rows.
- The whole settings page with icons and colors: each part's icon on its own color in the sidebar
  and on its title, buttons with icons colored by what they do, card titles with icons, less room
  around pages and cards, General's cards packed in two columns, rows' actions as icon buttons,
  Providers one line a model.
- Saving the list builds the page's state once, not three times (the server skips its own writes);
  a sort or filter changed on the page isn't undone by an older state.
- Contexts with two decimals (1.05M, not rounded up to 1.1M), on the page and in the status bar;
  the exact count on hover. Checked against models.dev for every model: the data is right.
- Logs are kept 3 days by default instead of 30 (Advanced → Logs changes it).

## 0.1.36 (2026-11-02)

- Voice: Space in an empty box (or /voice) starts listening at once, no second key; what you say
  shows in the box as you speak, and Enter sends it, all of it as one message. Keys wait while the
  last part is transcribed (an Enter then sent only the part heard so far, and the rest stayed in
  the box). Esc cancels; Space pauses and goes on. While a task works, it's sent as typed then.

## 0.1.35 (2026-11-02)

- Settings page, Your list: every column sorts by the value it shows, ↑ smallest first and ↓
  largest first, the first click the useful way (Model A→Z, Provider your ranking, Context and
  Abilities most first, Tools/Thinking/Images with first, prices cheapest first, Works? fastest
  first). Works? sorts by the test's time; failed and untested models (no time), unknown prices and
  contexts are last either way (untested before failed). Clicks still stack sorts (each breaks the
  ties of the ones before). A sort kept from before is converted.
- A sort redraws the table once (it was redrawn again half a second later, when the page's own
  saved sort came back from the server as a change); the header spins until the new order is drawn,
  and while tests run the sort line says the order moves as results come in.
- Stop (and every button in the table) works at the first click while tests run: the table was
  redrawn at every result, replacing buttons between a click's press and release. Now it's redrawn
  at most every 400 ms, never while the mouse button is down, Stop keeps its place and acts on press.

## 0.1.34 (2026-11-02)

- Model tests on the settings page (Test all, Test selected, a row's Test and Hello) wait 10
  seconds for an answer by default, not 90; the Timeout box next to Test all changes it (1 to 600
  seconds, kept in the config as testTimeout).
- Sorting by Works? puts the fastest working model first (by its test's time), then the untested,
  then the ones that don't work.

## 0.1.33 (2026-11-01)

- Text you may need can be selected and copied, not only the conversation: drag to select (copied
  when you let go), double-click to copy a word (an address, a path, a model's name). Inside a
  dialog (the settings page's address, /help, /context, /diff, the background logs, a permission's
  command, the choices), the header's folder (a double click copies the whole path, also when it's
  shown cut), the input box and the status bar. Not the tab bar, the borders or the key hints. A
  plain click in a dialog still does its job (a tab in the background logs). /help lists it, and
  Shift+drag (Option+drag on macOS) for the terminal's own selection.
- Windows: the browser opens through Windows' URL handler (rundll32 url.dll,FileProtocolHandler)
  instead of `cmd /c start`, for /settings and an MCP server's sign-in page.

## 0.1.32 (2026-11-01)

- Dialogs: pickers (`/select_model`, `/resume`, `/rewind`, `/export`…), permission questions, typed
  questions (`/rename`, "what should it do instead?") and what commands show (`/help`, `/context`,
  `/cost`, `/diff`, `/mcp`, `/doctor`, `/model_info`) open in a box over the conversation: 70% of
  the width, as tall as what's in it (70% at most), everything behind dimmed. A short list is
  cards (name, description under it); a permission shows what it's about (this task's last lines)
  above the choices; long text scrolls. Esc closes any of them; a question the model asks closes
  an open dialog so it can be answered.
- Commands that run in the background: `run_command` with `background: true` (a dev server, a
  watcher) answers after a few seconds and keeps it running; the `background` tool reads its new
  output, lists them, stops one; the model hears when one exits. `⚙ 1 running` in the status bar;
  `Alt+B` (or `/background`) shows their logs live in a dialog, a tab each (←/→, a click), ↑/↓ and
  PgUp/PgDn scroll, K twice stops one and closes its tab. Everything still running is stopped when
  HeartCode exits. Alt+B only acts in an empty box (Option+← sends the same keys: the word jump).
- `/context`: what fills the context window, part by part (system prompt, tools, your messages,
  notes, replies, tool results whole and as pointers), the room left, and the biggest pieces.
- The wrap-up after a task (notes, research pages kept or dropped, throwaway files removed) runs
  after the answer is back, beside what you do next, on a connection of its own; it keeps a file a
  new message may use. `heart -p` prints the result first and exits once it's done; `/exit` waits
  for it.
- Web search: your own SearXNG (settings page → General → Web search: its address in its own row,
  with Test), and the engines in the order you set (↑/↓, each switchable). They're asked in that
  order: the next only when one hasn't found enough, failed or took over 3 s; the rest aren't asked
  once there's enough. A SearXNG's JSON API is used when it's on there.
- `/select_model` has an "auto" row (back to your whole list, forgetting this folder's choice), and
  a folder that picked its own models says so at start.
- `/` commands in alphabetical order (the `/` menu and `/help`).
- Settings page: one light/dark button at the top right instead of the switch in the sidebar; on a
  phone, the top bar no longer grows taller than its tabs. Typing and pasting in the SearXNG and
  skill-URL boxes work (an Enter handler cancelled every other key).

## 0.1.31 (2026-11-01)

- Commands typed while HeartCode works run at once instead of waiting in the queue, when they leave
  the conversation alone: `/help`, `/cost`, `/model_info`, `/diff`, `/copy`, `/mcp`, `/doctor`,
  `/toggle_thinking`, `/btw`, `/rename`, `/export`, `/tab`, `/close_tab`, `/exit`, `/settings`,
  `/login_mcp`, `/install_skill`, `/import`, `/voice`, `/select_model`. The ones that change it
  (`/compact`, `/clear_chat`, `/resume`, `/rewind`, `/tree`, `/fork`, `/init`, skills, `/tidy_memory`,
  `/test_model`, `/reset`) still wait until it's done.
- `/select_model` while it works: the task goes on with its models, yours from the next message.
  `/exit` while it works asks first (that stops the task).
- One question on screen at a time: a command's picker and the task's question (a permission)
  take turns instead of drawing over each other.

## 0.1.30 (2026-11-01)

- Settings page: the sidebar is 7 items in 4 groups split by lines (Models · General, Notifications ·
  Skills, MCP servers, System prompt · Advanced); merged pages have tabs (Your list / Providers,
  Settings / Status bar, Logs / Files) and every old address still opens its tab. General is one
  calm column of cards (permissions three across, colors four across, rows with the control on the
  right), and voice input is a form (this machine or a provider, model, language) instead of JSON.
  "Testing…" and warnings are amber, not the green that means "works".
- Headless (`heart -p`) output keeps Claude Code's shape for MCP tools: the `init` event lists each
  as `mcp__<server>__<tool>`, and an MCP call's `tool_use` is named so, with the tool's own
  arguments (it went out as HeartCode's one `mcp` tool since 0.1.28, which programs reading the
  stream, like Nibedita, don't know).
- `--no-memory` now also keeps web pages out of the project (no `.heartcode/research/`), and helpers
  follow it.
- SKILL.md brought up to date: no helper step limit, how the model reaches MCP tools, a model with
  room before summarizing, and what a run leaves (research, notes, the wrap-up) and the extra
  requests it makes (the review).

## 0.1.29 (2026-11-01)

- Telegram notifications: a message on your phone when a task finishes (the task, how long it took,
  the answer), fails (the error), or HeartCode waits for you (a question or a permission). Set up on
  the settings page's new Notifications page: make a bot with @BotFather, paste its token, press
  Start in the bot, and HeartCode finds your chat and says hello. Each kind can be switched off; a
  test button; Disconnect forgets the token. The token is never shown whole or logged; a message
  that can't be sent never holds up the work.
  A token saved before Start was pressed in the bot no longer leaves notifications silently off:
  the chat is found (and saved) the first time one is sent.

## 0.1.28 (2026-11-01)

- When a conversation outgrows the current model's context window and you have other models selected,
  HeartCode now moves to a model with room instead of compacting — nothing is summarized away when a
  roomier model is available. It scans your model list in order, so it picks your highest-priority
  model that can hold the whole conversation; if none of your models has more room, it compacts as
  before (uses what's available). With a single pinned model, nothing changes.
- Learning that actually keeps what it learns, per project:
  - Every web page HeartCode reads is saved whole as Markdown in `.heartcode/research/` (one file
    per page, its address as the name, a header with the URL, title, date and what it was looking
    for; real Markdown tables; the folder ignores itself in git). Helpers' pages are saved too.
  - `web_fetch` takes `look_for`: a long page comes as its outline plus the parts that match, with
    line numbers into the saved file — not just the first 10,000 characters.
  - `web_search` offers matching pages this project already has first (with the date each was read);
    `fresh: true` searches the web anyway. Matching notes and saved pages come with each message.
  - When a task that read the web, ran commands or made files ends, a wrap-up step saves what's
    worth knowing as notes (project or global), keeps each page it read (with what it was used for)
    or deletes it as junk, and removes throwaway files and empty folders the task made.
  - Lessons learned from fixes now go to the project when they only hold there (they all went
    global before); note names are cut at a word's end; saving a note that repeats one says so.
- Less in every request:
  - MCP tools are listed by name with one line each (one `mcp` tool), not each tool's whole schema:
    ~13,400 → ~1,800 tokens for two browser servers. A call whose arguments don't fit gets the
    tool's arguments back with what's wrong (and "did you mean"), and isn't run. The 100-tool cap is gone.
  - Every sizable tool result is saved to a file when it comes (`~/.heart/outputs/`, kept with the
    chat, deleted with it); past 8 long results, all but the newest 4 become a pointer to their file.
  - The UI guide left the system prompt: it comes with a message about a UI, or with the first UI
    file written.
  - Older conversations' MCP calls (made by their own `mcp__server__tool` names) are rewritten as
    `mcp` calls when resumed.
- Done means done:
  - The first file change of a message waits for a plan (the todo list, each step with how it'll be checked).
  - Saying it's done after changing files without running anything since: sent back to check it.
    Naming files as made that don't exist: sent back.
  - Before a task with changes ends, another of your models (or the same one, fresh) reviews it
    against your request, plan, changes and what was run: YES, or NO with what's wrong, which goes
    back to be fixed.
  - Nothing stops a task but Esc: going round in circles (the same call five times, ten repeated
    calls, eight failing commands, replies that loop) hands over to the next model in your list, or
    warns and goes on; a server that keeps failing is waited out, not given up on. Reminders about
    unfinished work repeat as long as the model makes progress (no count). The page check clicks
    every control and looks again whenever pages changed (no 30-button, 2-page or 3-look caps).
- Fixed: tool outputs saved in the same millisecond overwrote each other; HeartCode's own research
  files showed up as a command's file changes (and in /rewind).
- Helpers' replies are shown in full under their name (only the title showed before), printed whole
  when each finishes so helpers working side by side don't interleave.
- Helpers (the agent tool) no longer stop at 25 steps — like the main session, they run until the job
  is done (Esc stops them; --max-turns still applies if you set it).

## 0.1.27 (2026-10-31)

- A built-in computer-use MCP server (@zavora-ai/computer-use-mcp), off by default: switch it on in
  /settings → MCP servers (or see it with /mcp) to let a capable vision model control your desktop —
  screenshots, mouse, keyboard, clipboard. It's off by default because it controls your whole machine
  and needs the OS's screen/accessibility permission and a model that's good at computer use.
- /mcp now lists installed-but-off servers too (marked "off"), not only the running ones.

- Features that need an outside tool now say so. The settings page's General tab has an "External
  tools" card that lists each such feature (voice input, browser preview/UI review, installing skills
  from GitHub), ticks the ready ones, and grays out the rest with what to install — just the name of
  what's needed, since how to install it differs by OS. /doctor shows the same in the CLI.

- MCP servers now show whether they need signing in. In the CLI, /mcp lists every server with its
  status: "local · no sign-in", "signed in", or "sign-in needed". In the settings page, each remote
  server on the MCP page shows a "signed in" / "sign-in needed" badge and a Sign in button (it opens
  your browser; available when the page was opened from HeartCode with /settings). Local servers show
  no sign-in, since they don't need it.

- The settings page's Skills page can install a skill from a GitHub repo or URL (owner/repo, a repo
  link, or a link to a SKILL.md) — the /install_skill command, now a button and input. Skills show
  with the /skill: prefix throughout the page.
- The settings page can import from other coding CLIs (the /import command): "Import from other tools"
  on the Skills page lists the skills, commands, MCP servers, instructions and memory found in Claude
  Code, Cursor, Gemini CLI and Codex, grouped with checkboxes, and brings in what you tick.

- /install_skill <github repo or SKILL.md url> installs a skill straight from GitHub (or any URL) —
  "user/repo", a repo link, a .git URL, or a link to a SKILL.md. It clones (or downloads a tarball)
  and installs every skill it finds; add --project to keep it to this folder. Run it as /skill:<name>.
- /help now lists the keyboard shortcuts (voice, tabs, the message queue, scrolling, permissions,
  stop), read from your effective keybindings.

- Skills are now typed as /skill:name, so they're easy to tell apart from HeartCode's own commands
  (and can't clash with them). The command menu and /help show the /skill: form; typing a bare
  /name of a skill points you to /skill:name. Built-in commands (/help, /settings, …) are unchanged.
- The settings page (/settings) has a visual Status bar editor: drag items into each line, drop some
  on the right to push them to the edge, add or remove lines, turn the whole bar off, and see a live
  preview — no editing config.json by hand. Saved changes apply to a running HeartCode right away.
- Before building, HeartCode now checks what the project already has and reuses it (DRY), keeps code
  clean with self-explaining names, and adds comments only where something is genuinely non-obvious.
- Research is remembered per project: HeartCode checks the project's memory before searching, and
  saves what it learns (a library's API, setup, a design direction, with the source) as a project
  note, so later sessions reuse it instead of searching again.
- Esc no longer stops a running task on a single stray tap: it asks for a second Esc within 2.5s
  first. Flushing the queue (Alt+S / Alt+A) still stops at once.
- When the model describes a next step but stops without doing it, HeartCode nudges it once to finish
  the work (alongside the existing nudge for unfinished todo items).
- The status bar is configurable. "statusBar" in config.json is a list of lines; each line is a list
  of item names (all left-aligned) or { "left": [...], "right": [...] } to push some to the right
  edge. Item names: provider, model, mode, thinking, images, ctx, tps, cost, autocompact, worktree,
  permissions. "statusBar": false hides the whole bar. Left out, it keeps the default two-line
  layout. Changes to config.json apply live. Example:
  "statusBar": [["provider", "model"], { "left": ["ctx", "tps"], "right": ["permissions"] }]
- Text you type while the model is answering keeps its cursor: when the answer finishes, the cursor
  stays where it was in what you'd typed, instead of jumping to the start of the line.
- The built-in keyboard shortcuts moved off Ctrl, which collided with the shell and line editing
  (Ctrl+N/P history, Ctrl+T transpose, Ctrl+Q flow-control, Ctrl+\ quit), onto Alt/Option: tabs are
  Alt+T (new), Alt+W (close), Alt+N/Alt+P (switch, and Alt+1…9 to jump); the message queue is Alt+S
  (send first), Alt+A (send all), Alt+M (change when-done). Ctrl+PgUp/PgDn still cycle tabs for
  terminals without an Option-as-Meta key. Scrolling (Shift+↑↓, Alt+↑↓) is unchanged. On macOS
  Terminal.app, Alt shortcuts need "Use Option as Meta key" on (Settings → Profiles → Keyboard);
  keybindings.json can remap any of them.
- Voice input without the /voice command: when voice is set up, press Space while the input box is
  empty and it starts listening straight away (Space again to pause, Enter to finish, Esc to cancel).
  The shortcut is shown in the header hint ("Space talk (voice)"). With text already in the box, or
  when voice isn't set up, Space types a space as before.

## 0.1.26 (2026-10-31)

- edit_file can now change a file by line number: give start_line (and end_line for a range) with the
  new replace text and no search is needed — so a weak model that can't reproduce the file's exact
  bytes can still edit it, and a line edit can't mis-match. "replace": "" with a range deletes those
  lines. Text-based search still works exactly as before.
- A failed edit_file (the SEARCH text not matching) no longer sends the model in circles. The error
  now shows a line-by-line diff of what it sent (✗) against what the file actually has (✓) at the
  right place — found by how alike the lines are, not loose word overlap — so a one-character or
  whitespace mistake is obvious. If the same file misses twice in a row, the error includes the file
  itself with line numbers (the whole thing if short, else the lines around the target) and steers
  the model to edit by line number (start_line/end_line), copy an exact block, or use write_file —
  so it can't keep guessing. The count clears once an edit to that file lands.

## 0.1.25 (2026-10-31)

- The model(s) you choose for a folder with /select_model are remembered per folder, in
  .heartcode/models.json, and restored when you open that folder again; auto stays auto (the file
  is removed). A -m model on the command line still wins for that run.
- The status bar and the working spinner use two lines instead of cramming everything onto one: the
  status shows the model and what it can do on one line, the run's stats and controls on the next;
  the spinner shows what it's doing, with the elapsed time and Esc on the line below.
- When a chosen set or auto rotates to a fallback (the model answering now isn't your first/preferred
  one, because it failed), the status bar marks that model with a yellow "↻" so you can see at a
  glance it came after rotating. No rotation, or back on the first model: no marker.

## 0.1.24 (2026-10-31)

- A pinned model (one picked with /select_model, or -m) is now used by the helpers it spawns too:
  with a model pinned, HeartCode won't hand a helper's job to another of your models, and a
  helper uses the pinned model even if a different one is named. Auto mode still spreads work
  across your models as before.
- A built page is now actually driven like a user before it's called done, not just loaded: HeartCode
  fills the inputs, clicks every button, and toggles every checkbox in the headless browser, and
  any error a control throws (a dead button, a popup that fails) is a must-fix, fed back to the
  model to fix and re-test — like Replit's test-and-fix loop. (Navigation is blocked so one click
  can't end the test.) These failures also become lessons.
- HeartCode now learns from its mistakes in any language, not just web: when something it ran
  failed and then passed after a fix (a Python traceback, a failing test, a build error, a
  broken button in the browser…), it saves the fix as a one-line rule in memory, tagged by
  technology, and recalls it on later tasks of the same kind so the mistake isn't repeated.
  Near-duplicate lessons are skipped. A rerun only counts as a fix if a file was edited between.

- When the model uses any external tool, library, API or framework, it now goes to the official
  source first — always, even when it's sure it knows — assumes its memory is stale, relearns the
  current way from that official page, then acts on it. Official docs/sites/repos come first;
  blogs, listicles and memory are a last resort. (A change to the project's own code, or a question
  the code answers, still needs no lookup.)
  This reminder is repeated across the prompt (research, how it works, on a failure, using a tool,
  every message, and for small models) so a model is far more likely to actually do it.

## 0.1.23 (2026-10-31)

- The "retrying in 0 seconds" message no longer lingers on the spinner while the retried request is
  in flight: the countdown is cleared the moment the wait ends and the new request starts.
- "Make sure it works" now applies to everything the model builds, not just web pages: before it
  finishes it must run what it made and see it work — a CLI with real input, a server by calling
  its endpoints, a library by a small usage snippet, tests if there are any — not just "no error".
- A page the model builds is now checked that it actually works, not just how it looks: HeartCode
  reads the browser console when it opens the page, and any JavaScript error (an unclosed brace, a
  wrong name, a blocked resource) is a must-fix blocker fed back to the model before it can finish.
- While retrying, the retry message and the "responding / waiting for model" timer are on separate
  lines instead of one long line that got cut off.
- A page the model builds is now checked that it actually works even when no browser is available,
  and verification never passes silently: HeartCode statically catches JavaScript that doesn't
  parse and the Tailwind-CDN @apply trap (applying a class you defined yourself, which throws
  "Cannot apply unknown utility class"); and if it couldn't open the page in a browser at all,
  the model is told so and must verify it itself before finishing, instead of assuming it's fine.
- A model pinned in one CLI (/select_model) is now truly session-local: changing the model order
  on the settings page (or in another instance) no longer unpins it or switches its model — that
  only affects instances on auto. The pin isn't written to disk either, so it can't become
  another instance's #1. (Before, a model-order change silently switched every running instance.)
- /select_model now picks the model(s) for this session: tick one to pin it (no rotation), several
  to rotate among just those, or all/none for auto (your whole list). /select_model <model> pins,
  /select_model a, b, c chooses a set, /select_model auto goes back to the list. It's session-local
  — your saved ranking (settings page) is untouched and stays the default for new sessions. The
  status bar shows it: "auto (model) (N)", a pinned model's name alone, or "model (K chosen)".
  A single pinned/chosen set is also what spawned helpers use (no handing off outside the set).
  In the picker, Ctrl+A ticks all and Ctrl+N unticks all, so you can clear then tick what you want.
- Command and @file suggestions now show while the model is working, not only at an empty prompt:
  type `/` or `@`, use ↑/↓ and Tab to complete; Enter queues the command to run when the task is done.
- The browser (chrome-devtools) no longer litters the project: it runs in its own scratch directory,
  so a screenshot or snapshot the model saves by a bare name (screenshot.png, snapshot.txt) lands
  there instead of the project folder. Pages are still opened by absolute path, so nothing breaks.
- The built-in Chrome (chrome-devtools) runs headless (no window) with its own throwaway profile, so
  it doesn't pop up a window, works over SSH, and runs don't fight over one profile. Override `args`
  in ~/.heart/mcp.json for a visible browser.

## 0.1.22 (2026-10-31)

- Times are written out: "responding 5 hours 33 minutes", "took 1 minute 25 seconds", "retrying in
  10 seconds", "thought for 12 seconds", "resumed … 3 hours ago" (the two biggest units).
- Ctrl+R no longer starts voice: /voice does (keybindings.json can still give it a key).
- Click a tab to go to it.
- /rewind puts a message of several lines back in the input box whole (only its last line came back).
- The key hints say what a key does: "Shift+Tab change permissions", "Ctrl+T open a new tab".
- Finding its way in a project, in this order: the model sees every entry of the project root
  (names only; what .gitignore leaves out is marked), then goes folder by folder (list_files with
  a path) and searches; a language server only when the task needs code followed across files.
- Language servers are the model's choice, for any language: it finds out which one fits, checks
  it's installed, and uses it with the new lsp tool (definition, references, hover, errors).
  HeartCode remembers it for the project, and checks each edit of such files with it. No built-in
  list any more.
- find_command: the model checks whether a command is installed before it relies on it (instant,
  runs nothing).
- Building a UI: the model researches the best real examples of that exact kind of screen and
  the current UI library for the stack, writes a design brief and its own checklist from them,
  builds with the library, then looks at screenshots (desktop and phone) and fixes what's off. A
  model that can't see has one of your models that can check them.
- The status bar says how many providers are on and how many models are in your list:
  "local (2) · qwen3 (3)".
- A queue for messages typed while it works: Enter adds one (shown above the input, numbered).
  When the answer is done they go all together, as one message, or one by one: Ctrl+_ switches
  (saved). Ctrl+] stops the answer and sends the first one now, Ctrl+\ sends them all now, as one
  message (one request). The model no longer gets them in the middle of an answer.
- Web search asks several engines at once and puts their results together: public SearXNG
  instances (from searx.space; five at a time, the next five when none answers well, pages 2–3
  when the first has few good results), Mwmbl, DuckDuckGo, and for coding questions Stack Overflow,
  npm and GitHub. Each result is ranked by the query's words in it (rare words count more) and by
  how many engines found it, and says where it came from. Searching fails only when every engine
  does; then the model is told search can't be reached, instead of "try other words" again and again.
- What the model makes: stability and UI/UX come first.
- A page it builds or restyles is opened in the built-in browser when it says it's done: a model
  that can see reviews the screenshots (desktop and phone width) in a request of its own and lists
  what's wrong, and the model fixes it (twice per message at most).
- A reply that goes into a loop (the same text over and over) is cut, and the model asked again.
- A path the model copied wrong (the project's long path without its first "/", or with folder
  names run together) is read as the project path it meant; a command that went outside the
  project says where the project is.
- Searches, page reads and file reads asked for in one reply run at the same time, and servers are
  asked for several calls per reply (parallel_tool_calls). The model is told to look things up
  together, and to get everything a task needs before doing it, as much as it takes.
- A search, page, read or command made again in the same message, with nothing changed since,
  isn't run again: the model gets the earlier result. Ten such repeats stop the message; four
  failing commands in a row get a "rethink this" note.
- The model researches the kind of thing it's asked to make, not the names in the request, and
  installs only what its plan needs, after making sure it's the real one.

## 0.1.21 (2026-10-31)

- How long HeartCode took to answer: the spinner counts "responding 45s" while it works, and when
  it's done a line stays under the answer ("✻ took 1m 12s"). Time spent waiting for your answer
  to its questions isn't counted, and the line doesn't keep counting after it's done.
- The mouse wheel scrolls just the conversation: the tabs, the input and the status bar stay where
  they are.
- Select text in the conversation by dragging with the mouse: it's highlighted and copied when you
  let go ("copied 42 characters"). A click or a key clears it.
- Keys to scroll the conversation: Shift+↑/↓ (3 lines), Alt+↑/↓ or PgUp/PgDn (a page).
- Closing a tab (Ctrl+Q, or the new /close_tab) asks first.
- The model's answers are drawn as Markdown as they stream in: headings, **bold**, *italic*,
  `code`, lists, quotes, code blocks and rules (/copy and /export keep the Markdown as written).
  The thinking too, and answers in sessions and tabs from before, when they're shown again.
- The model is told to give choices as a numbered list, and to keep to simple Markdown (no tables).

## 0.1.20 (2026-10-31)

- The settings page's accent is green.
- A System / Light / Dark switch at the bottom of the settings page's sidebar (System follows your
  computer's setting).
- Voice works like Claude Code's: /voice (or Ctrl+R), Space to talk (again to pause, again to go
  on), Enter to finish, Esc to cancel; what you say shows in the input box as you say it.

## 0.1.19 (2026-10-30)

- The settings page, redone: one accent color, calmer lists (a row's buttons
  show when you point at it), clearer type, hover, press and focus states, dialogs that animate in,
  and a layout that works on a phone too.
- A provider switched off is gone from everywhere it was still showing: the status bar (it showed
  the off provider's model when only one other model was on), `heart providers`, /select_model,
  and on the settings page Your models, its count, Test all and the provider ranking. Its models
  keep their places in your list for when it's on again.
- /rewind numbers your messages, newest first.
- The settings page says "Disconnected" and can't be used once it's turned off (in HeartCode or
  with Ctrl+C), instead of failing quietly.
- The compaction switch on the settings page says 85%, as it is now.

## 0.1.18 (2026-10-30)

- Before building anything, the model researches it first (the current, most recommended way and
  the latest stable versions, from the web and the official docs), plans the whole job, and asks
  what it still isn't sure of: free models' training data is old.
- Tab names are at most 20 characters, "..." included.
- Settings changed while HeartCode works now reach it at once, every time: before every request and
  before each tool's result is cut to the context window, HeartCode takes in what changed (it no longer
  depends on the file watcher being quick enough). A model's context window, set up on the settings
  page mid-task, is used from the next step, also by helpers (the agent tool) already at work, which
  used to keep the old one until they finished.
- Auto-compact when the conversation takes 85% of the window of the model answering (room is kept
  for the reply), no longer every 100 messages: a long session is no longer summarized at a few
  percent of a big window. When the model list moves on to a model with a smaller window, the
  conversation is compacted for that model before it's sent, instead of being refused as too big.
  The spinner says how full it is ("context 86% full (~660k of 768k)").
- A running HeartCode no longer overwrites what you set up for a model: saving what it learned
  about the model (token counts, limits) used to write its old copy of your settings back over them.

## 0.1.17 (2026-10-30)

- Stronger system prompts (tool mode and guided mode for small models): act instead of describing,
  don't guess paths or APIs, search the web when unsure or knowledge is dated, never stop until the
  request is done, verify by output, and answer short and to the point. Small local models follow
  these far better.
- The system prompt now tells the model the OS and shell it's running on (e.g. "macOS (darwin, arm64),
  shell zsh"), and how to find and install a tool it needs: use what's already there, else install it
  the right way for this OS (asking first unless commands are already allowed).

## 0.1.16 (2026-10-30)

- Switch a provider off (and on again) on the settings page, without deleting it: its key and its
  models in your list stay, but `auto` skips them, also in a HeartCode running already. `-m
  provider/model` still runs one of its models. `heart providers` says which are off; `heart models
  --all --json` gives them `off: true`.

## 0.1.15 (2026-10-30)

- Settings page, Providers & models: Test on each model sends it "Hello" and shows what was sent
  and what came back. Tick several and Test them all at once (a provider's one after another, for
  its rate limit); then keep ticked only the ones that answered.
- Free only: just the models a provider's list prices at $0, marked free; sort by price puts them first.
- Prices read right: Airforce's were 100 times too high (its list is in cents), Cloudflare's are read
  now. Model lists saved before are read again.
- Each provider has a box to add a model by its name; one it has already, or one in your list, is
  said and shown instead.

## 0.1.14 (2026-10-30)

- Settings page, Providers & models: one full-width list. Tick models (or a whole provider, or
  everything shown) and add them to your list or take them off it at once; a click on one still
  adds or removes it. Each provider is one line; its model list switch, the models added by name
  and Delete are in its Edit dialog. Your list is a button to the Your models page, which now has
  what to do when a model fails.

## 0.1.13 (2026-10-30)

- Settings no longer go back by themselves: a save writes only what changed, so another HeartCode
  or settings page with an older copy doesn't undo your change (and keys HeartCode doesn't know stay).
- A settings change reaches every HeartCode running on the same settings at once, mid-task too: the
  model order, prompts and HEARTCODE.md, hooks, skills, MCP servers. Open settings pages update by themselves.
- `--temp` runs going on at once share one throwaway folder: a change in one reaches the others,
  never your real settings. Ctrl+C now cleans it up too.
- Settings page: nothing is kept in the browser (the provider ranking, sorts and folds are in
  ~/.heart); Save order is always there; Invert selection on Your models.

## 0.1.12 (2026-10-30)

- `auto` is the name for your model list (#1, then the next when one fails); `default` still works.
- Models are written `provider/model` (`-m groq/openai/gpt-oss-120b`); the old `"provider model"` still works.
- `heart models` prints what `-m` takes, one per line (`auto` first); `--json` gives an `id` for each.
- `--fallback-model <provider/model>`, as in `claude -p`: tried after the `-m` model when it fails.
- Settings changed while HeartCode runs (also `-p`, stream-json and editors over ACP) are taken in
  without a restart: a new model order from the running task's next request.
- Settings page: adding a provider, an MCP server or a skill opens a dialog; every dialog is 70% of
  the screen wide. Your models can be sorted by a provider ranking you drag into order.

## 0.1.11 (2026-10-30)

- A changelog (this file) in place of the old TODO list.

## 0.1.10 (2026-10-30)

- Any model error (a rate limit, an outage, "request too large", a bad model name, a wrong key…)
  moves on to the next model in your list, another provider's first, without the app using
  HeartCode seeing it. A run stops with an error only when every model has failed.
- No more token estimates deciding when to shrink a request or switch models. A long
  conversation is summarized every 100 messages instead.
- Settings: the rotation choice "at any error" is gone; it now works the same as "at its first
  failure".

## 0.1.9 (2026-10-29)

- After an error, the next model tried is from another provider; the failing provider's other
  models come only after every provider has had a go.
- Model lists in Cloudflare's format (`{ "result": [...] }`) are read.
- Settings: model lists no longer stay stuck on "loading…", and an empty saved list is fetched again.
- A shorter system prompt, with the duplicates taken out.

## 0.1.8 (2026-10-29)

- Settings page: model tests run on the server, long model lists scroll smoothly, prices are
  shown, and "Test all" shows its progress.

## 0.1.7 (2026-10-29)

- Each request is fitted to the model it goes to (images, tool calls, thinking).
- Safer file changes.
- Better handing of work to the other models.

## 0.1.6 (2026-10-29)

- Better handing of work to the other models.
- A helper's steps are sent to apps using HeartCode, like Claude Code's subagents.
- Fixed switching models.
- npm page: GitHub links and keywords.

## 0.1.5 (2026-10-28)

- Several helpers can run at once; thinking is shown with its name; the model lists show what
  each model can do.
- Tab only completes, it doesn't send.

## 0.1.3 (2026-10-28)

- Another of your models does what the one in use can't (for example, looking at an image).
- A path typed at the prompt is no longer taken for a command.

## 0.1.2 (2026-10-28)

- Logging: the size on disk, and a Delete all button.
- Refresh model data from models.dev.
- A Test button on the Your models page, a simpler list, and `-latest` model names matched in models.dev.
- Screenshots in the README.

## 0.1.1 (2026-10-28)

- First release: MCP tools as real tools, fallback models that keep going, a model Test button.
- The npm package holds only what HeartCode needs to run.
- README, MIT license, and failures described in SKILL.md.
