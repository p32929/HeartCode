// What both threads know about the command line and the slash commands: the help text, the sections
// (/help and the "/" menu are built from them), which commands run beside a task, each command's
// choices, the keyboard help, and the flags `heart` takes. Light on purpose: the main thread (the
// screen, src/host.js) imports it to draw the menu and tell a command from a message; the engine
// (src/app.js, in a worker) imports it to run them.
import { c, prettyKey } from './ui.js'
import { CONFIG_FILE } from './config.js'

export const HELP = `${c.magenta('♥')} ${c.bold('HeartCode')} — a coding CLI for any local or OpenAI-compatible model

${c.bold('usage')}
  heart                              interactive session in this folder (or: heart .)
  heart ~/code/my-app                in that folder (a folder, not a file)
  heart "fix the failing test"       run one task and exit
  heart providers                    list added providers
  heart models [filter]              what -m takes, one per line: "auto" (the list), then each model
                                     as provider/model, #1 first
  heart models --all [filter]        every switched-on provider's models (provider/model)
  heart models --json                as JSON (with --all too), for other programs
  heart config                       show the config file
  heart settings                     change providers, models and settings in the browser

${c.bold('options')}
  -u, --base-url <url>   use this server for this run (add --save to keep it)
  -m, --model <name>     this model alone for this run (provider/model, or a model of #1's provider);
                         "auto" (the default): the list, #1 then the next when one fails
      --fallback-model <name>  after -m's model when it fails (repeatable)
      --api-key <key>    API key for --base-url
  -y, --yes              do everything without asking (the default; through --acp, an editor: ask)
      --ask              ask before every edit and command, this run
      --allow <list>, --ask <list>  permission switches for this run, from: edit, readonly (read-only commands), shell (other
                         commands), web, mcp: --allow edit,web --ask shell
  -C, --cwd <dir>        project folder (default: current folder)
      --temp             keep nothing: a throwaway settings folder (providers, model info,
                         prices and notes copied in), shared by the --temp runs going on at once
                         and deleted after the last, with its logs; ~/.heart and the project's
                         .heartcode/ aren't touched (their notes and research are read from a copy)
      --context <n>      context window size in tokens
      --save             keep the given -u/-m/--api-key/... in ${CONFIG_FILE}
  -w, --worktree         work in a new git worktree and branch (--worktree=name to name it,
                         or to continue in it); removed on exit if nothing changed
  -c, --continue         continue the last session in this folder
  -r, --resume [n]       pick an earlier session to continue (or session n of this folder, or an id)
      --provider <name>  use this provider for this run (or -m provider/model)

${c.bold('headless')} (for other programs; flags and output as in Claude Code's -p)
  -p, --print                        run without the screen, print the answer, exit
      --output-format <f>            text (default), json, or stream-json (one JSON event per line)
      --input-format <f>             text (default; the prompt, or stdin) or stream-json (messages on stdin)
      --append-system-prompt <text>  added to HeartCode's system prompt
      --system-prompt <text>         instead of HeartCode's: the model is what this says, plus one line that its
                                     tools come through HeartCode. --system-prompt-file <file>: from a file
      --workflow                     turn HeartCode's own extras on (plan first, "not done" checks, reviews, memory,
                                     project map…); off in -p and --acp, where the program decides
      --mcp-config <file|json>       more MCP servers (repeatable); --strict-mcp-config: only those
      --skills-dir <dir>             more skills (repeatable)
      --allowedTools <list>          only these tools (HeartCode's or Claude Code's names: Read, Edit, Bash…)
      --disallowedTools <list>       never these tools
      --permission-mode <m>          all, commands, ask, plan (or bypassPermissions, acceptEdits, default);
                                     --dangerously-skip-permissions = all. Nothing is asked: the rest is declined
      --session-id <id>              start (or continue) the session with this id
      --orchestrate                  one model plans and checks, workers (the best of yours for each job)
                                     change files and run commands (interactive does this by default)
      --effort <level>               low, medium or high, for thinking models
      --no-memory                    don't read or write memory notes
      --max-retries <n>              give up on a failing request after n retries (headless default 10;
                                     interactive: until Esc)
      --max-turns <n>                stop after n model steps in one message (default: no limit)
      --verbose                      warnings and retries on stderr
      --logs <kinds>                 this run's logs, whatever the settings say: none, all, or some of
                                     tools, models, agent, errors, conversation, debug, requests (comma-separated)

${c.bold('editors')}  heartcode --acp   the Agent Client Protocol on stdin/stdout (Zed, JetBrains, Neovim)

${c.bold('env')}  HEART_BASE_URL, HEART_MODEL, HEART_API_KEY (or OPENAI_BASE_URL / OPENAI_API_KEY)
     HEART_LOG=<file>  every text log of this run in that one file, whatever is switched on (requests stay
                       in their own folder); HEART_LOG=off: no logs at all

${c.bold('in a session')}  attach an image with @path/to/shot.png · /help for commands`

// [name, description, takes an argument], by section. /help and the "/" menu are built from it.
export const SECTIONS = [
  ['providers and models', [
    ['/select_model', 'the mode, the orchestrator and workers (manual mode: the models that answer), for this folder or every project · typed: mode manual, workers: a, b, auto (HeartCode picks), global (as every project)', true],
  ]],
  ['settings', [
    ['/effort', 'how hard a thinking model thinks: low (the default), medium or high', true],
    ['/jobs', "the orchestrator's jobs of this message (Alt+O): each model tried and why, its steps with times, the watch's notes, its thinking and answer"],
    ['/workers', "which of your models take the orchestrator's jobs in this folder: none (the default: the orchestrator does everything) or the ones you tick (the /select_model screen, at Worker)", true],
    ['/mode', 'orchestrator (the default: one model plans and checks, workers do the jobs) or manual (your models answer in turn): the /select_model screen, at Mode', true],
    ['/notifications', 'a sound and/or a desktop notification when a task finishes, fails or waits for you: on or off'],
    ['/todos', 'the whole plan of the task at work, every step and its state (Alt+L)'],
    ['/voice', 'dictate a message (or Space in an empty box, once voice is set up): it shows in the box while speaking, Enter sends it, Esc cancels · with Hex, whisper-cli or OpenAI (/settings → General)'],
  ]],
  ['session', [
    ['/resume', 'continue an earlier session in this folder'],
    ['/rewind', 'go back to an earlier message: conversation, code or both (Esc Esc); what came after stays in /tree'],
    ['/tree', "every message on every branch of this session: go to any, the files follow, a summary of the branch left behind comes along"],
    ['/rename', 'name this session (shown in /resume)', true],
    ['/fork', 'go on in a copy of this session (the original stays in /resume)'],
    ['/export', 'save the conversation as Markdown, HTML or JSON', true],
    ['/copy', "copy the model's last answer to the clipboard"],
    ['/diff', 'every change HeartCode made to files in this session (add a file name to see one)', true],
    ['/init', 'look at the project and write AGENTS.md: its commands, conventions and layout'],
    ['/btw', 'ask something on the side, also while it works; the answer stays out of the conversation', true],
    ['/council', 'ask your best 2-3 models the same hard question at once, then compare their answers'],
    ['/permissions', 'what runs without asking: the level, and a switch each for edits, read-only commands, other commands, web and MCP tools'],
    ['/cost', 'tokens used and what they cost, this session'],
    ['/context', "what's in the context now: system prompt, tools, messages, tool results, and the biggest pieces"],
    ['/background', 'commands running in the background (servers, watchers): their logs live, a tab each (Alt+B) · /background stop [id] · /background files', true],
    ['/model_info', 'what the model can do and how HeartCode uses it'],
    ['/tidy_memory', 'merge, update and link the memory notes now'],
    ['/import', 'bring commands, skills, MCP servers and memory from other CLIs'],
    ['/install_skill', 'install a skill from a GitHub repo or a SKILL.md URL (add --project for this folder only)', true],
    ['/doctor', 'check the outside tools HeartCode features need (voice, browser, git) and what to install'],
    ['/update', 'install the newest HeartCode (shows what changed first)'],
    ['/mcp', 'the MCP servers and whether each needs signing in'],
    ['/login_mcp', 'sign in (again) to a remote MCP server', true],
    ['/compact', 'summarize the conversation to free up context (add what to keep)', true],
    ['/clear_chat', 'forget the conversation'],
    ['/reset', "HeartCode's settings (or also providers, or everything) back to the start; asks for a code first"],
    ['/settings', 'change providers, models, settings, MCP servers, hooks, keys and skills in the browser'],
    ['/help', 'this list'],
    ['/tab', 'a new tab (Alt+T): another conversation beside this one · /tab worktree [name]: in its own git worktree · /tab 2: go to tab 2 (Alt+2; Alt+N/P: the next or previous) · Alt+W closes one', true],
    ['/close_tab', 'close this tab (Alt+W); asks first'],
    ['/exit', 'quit HeartCode (Alt+W closes just this tab)'],
  ]],
]
export const byName = (a, b) => a[0].localeCompare(b[0])
for (const [, list] of SECTIONS) list.sort(byName) // alphabetical, in /help and in the "/" menu
export const COMMANDS = SECTIONS.flatMap(([, list]) => list).sort(byName)
// Typed while a task works, these run at once, beside it: they leave the conversation alone. The
// others (/compact, /rewind, /resume, /init…) wait in the queue until it's done.
export const RIGHT_AWAY = new Set(['help', 'todos', 'cost', 'context', 'background', 'model_info', 'diff', 'copy', 'mcp', 'doctor', 'notifications', 'btw', 'rename', 'export', 'tab', 'close_tab', 'exit', 'quit', 'settings', 'login_mcp', 'install_skill', 'import', 'voice', 'select_model', 'effort', 'mode', 'workers', 'jobs'])
export const helpText = (sections) => sections.map(([title, list]) => `  ${c.bold(title)}\n` + list.map(([n, d]) => `  ${c.cyan(n.padEnd(17))}  ${d}`).join('\n')).join('\n\n')

// Choices for commands that take one (also offered in the "/" menu).
export const ARGS = {
  export: [['md', 'Markdown'], ['html', 'a web page'], ['json', 'the whole session file']],
  mode: [['orchestrator', 'one model plans and checks; each job goes to the best of yours for it'], ['manual', 'your models answer in turn (all of them, or the ones /select_model picks)']],
  effort: [['default', 'low: a little thinking, shown as it comes'], ['low', 'quick, less thinking'], ['medium', 'balanced'], ['high', 'thinks the longest']],
}

// A command: a built-in "/name", or a skill "/skill:name". A bare "/name" that matches a skill is
// still caught (slash points it to /skill:name). Anything else starting with "/" (a path like
// /Users/me/shot.png) is a message for the model. skills: the skill names here.
export function isCommandLine(line, skills = []) {
  if (/^\s*\/skill:\S/.test(line)) return true // any /skill:x is a command attempt; slash() says if the skill is unknown
  const name = /^\/([\w-]+)(?=\s|$)/.exec(line)?.[1]
  if (!name) return false
  return name === 'quit' || COMMANDS.some(([n]) => n === `/${name}`) || skills.includes(name)
}

// The keyboard shortcuts, as [keys, what] rows, read from the effective keybindings (keybindings.json
// can change any of them) plus the fixed ones (Space, Enter, Esc, Shift+Tab, Ctrl+C).
export function keysHelp(keys = {}, mouse = false, voice = false) {
  const forAct = (a) => Object.entries(keys).filter(([, v]) => v === a).map(([k]) => prettyKey(k)).join(' / ')
  const tabs = Object.values(keys).some((v) => /^tab_[1-9]$/.test(v))
  const rows = [
    [voice ? 'Space' : '', 'voice: listens at once, Enter sends what was said (in an empty box)'],
    ['Enter', 'send · while it works, queue the message (commands like /help, /cost, /select_model run at once)'],
    ['Option+Enter or Shift+Enter', 'new line in the box (also while it works)'],
    ['Ctrl+V', 'paste the clipboard at once (more than 5 lines: shown as one label, sent whole)'],
    ['Esc', 'while it works: twice stops the task (the first closes the suggestions, if open) · ↑ in an empty box: the last queued message back into it'],
    ['Esc Esc', 'rewind to an earlier message (at the prompt)'],
    ['Shift+Tab', 'change what runs without asking (permissions)'],
    [forAct('show_plan'), 'the whole plan in a box (only three of its steps show while it works)'],
    [forAct('show_jobs'), "the orchestrator's jobs: each model tried and why, its steps with times, the watch's notes, its thinking and answer"],
    [forAct('toggle_thinking'), 'show or hide all of the model\'s thinking (a hidden block is one line)'],
    [forAct('background_log'), "the background commands' logs in a dialog, a tab each (←/→ switch, ↑/↓ scroll, K twice stops one, Esc closes); with text in the box it moves back a word instead"],
    [forAct('new_tab'), 'new tab'],
    [forAct('close_tab'), 'close this tab'],
    [forAct('next_tab'), 'next tab'],
    [forAct('prev_tab'), 'previous tab'],
    [tabs ? 'Alt+1…9' : '', 'go to tab 1–9'],
    [forAct('send_first'), 'queue: send the first one now'],
    [forAct('send_all'), 'queue: send all now'],
    [forAct('queue_mode'), 'queue: one by one, or all together'],
    ['↑', 'queue: (box empty) open the queued messages: ↑↓ pick, Del remove, Enter edit, Esc close'],
    [forAct('join_queue'), 'queue: join the queued messages into one (to see and edit as one)'],
    [forAct('clear_queue'), 'queue: remove all queued messages'],
    [[forAct('scroll_up'), forAct('scroll_down')].filter(Boolean).join(' / '), 'scroll the conversation a page'],
    [[forAct('scroll_top'), forAct('scroll_bottom')].filter(Boolean).join(' / '), 'to the top / bottom of the conversation (scrolled up, it stays put while the answer comes in)'],
    [[forAct('scroll_line_up'), forAct('scroll_line_down')].filter(Boolean).join(' / '), 'scroll a few lines'],
    [[forAct('prev_message'), forAct('next_message')].filter(Boolean).join(' / '), 'to the message you sent before / after (past your last one: the bottom)'],
    ['Ctrl+C', 'twice stops · then again quits HeartCode'],
    [mouse ? 'Drag' : '', 'select and copy: the conversation, a dialog, the folder, the input, the status bar'],
    [mouse ? 'Double-click' : '', 'copy the word under it (an address, a path, a model)'],
    [mouse ? (process.platform === 'darwin' ? 'Option+drag' : 'Shift+drag') : '', "the terminal's own selection, past HeartCode's"],
    [mouse ? '' : 'Mouse', 'the terminal\'s own: select and copy as usual (switch "HeartCode takes the mouse" on in /settings → Appearance for the wheel to scroll only the conversation)'],
  ].filter(([k]) => k)
  return rows
}

// Terminal.app can't report Shift+Enter; Option+Enter works there ("Use Option as Meta key").
export const NEWLINE_KEY = process.env.TERM_PROGRAM === 'Apple_Terminal' ? 'Option+Enter' : 'Shift+Enter'

export { CLI_OPTIONS, parseCli, runKind, SUBCOMMANDS } from './cli.js'
