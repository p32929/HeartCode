// The command line, read by both threads: the main one first, with nothing else loaded, to tell which kind of run
// this is (the full screen, one task, headless, an editor) and start the engine at once; the engine to run it.
// The flags `heart` takes (node:util parseArgs), read by both threads: the main one to tell which kind
// of run this is (the screen, one task, headless, an editor), the engine to run it.
export const CLI_OPTIONS = {
  'base-url': { type: 'string', short: 'u' },
  model: { type: 'string', short: 'm' },
  'fallback-model': { type: 'string', multiple: true },
  'api-key': { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  ask: { type: 'boolean' },
  'hide-thinking': { type: 'boolean' },
  cwd: { type: 'string', short: 'C' },
  context: { type: 'string' },
  save: { type: 'boolean' },
  continue: { type: 'boolean', short: 'c' },
  resume: { type: 'boolean', short: 'r' },
  'resume-id': { type: 'string' },
  worktree: { type: 'string' },
  acp: { type: 'boolean' },
  provider: { type: 'string' },
  print: { type: 'boolean', short: 'p' },
  'output-format': { type: 'string' },
  'input-format': { type: 'string' },
  'append-system-prompt': { type: 'string' },
  'system-prompt': { type: 'string' },
  'system-prompt-file': { type: 'string' },
  'mcp-config': { type: 'string', multiple: true },
  'strict-mcp-config': { type: 'boolean' },
  'skills-dir': { type: 'string', multiple: true },
  allowedTools: { type: 'string', multiple: true },
  'allowed-tools': { type: 'string', multiple: true },
  disallowedTools: { type: 'string', multiple: true },
  'disallowed-tools': { type: 'string', multiple: true },
  'permission-mode': { type: 'string' },
  allow: { type: 'string' },
  'ask-for': { type: 'string' }, // --ask shell: the permission switches to ask about (rewritten from --ask <list>)
  'dangerously-skip-permissions': { type: 'boolean' },
  'session-id': { type: 'string' },
  effort: { type: 'string' },
  'no-memory': { type: 'boolean' },
  verbose: { type: 'boolean' },
  logs: { type: 'string' },
  'max-retries': { type: 'string' },
  'max-turns': { type: 'string' },
  orchestrate: { type: 'boolean' },
  workflow: { type: 'boolean' }, // -p, --acp: HeartCode's own extras on (reviews, nudges, notes, checks…)
  all: { type: 'boolean' }, // heart models --all
  json: { type: 'boolean' }, // heart models --json
  'include-partial-messages': { type: 'boolean' }, // stream-json: the replies as they come (thinking too)
  // accepted for drop-in use where Claude Code is expected; nothing to do in HeartCode
  autocompact: { type: 'string' },
  'exclude-dynamic-system-prompt-sections': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
}

// The command line as heartcode reads it: the rewrites that tell --ask <list> from --ask, -w from
// --worktree=name, and "--resume <id>" (an id follows it: isId says if the word is a saved session's)
// from a bare --resume. Returns { argv, f, positionals }.
import { parseArgs } from 'node:util'

export function parseCli(argv, isId) {
  argv = [...argv]
  const print = argv.includes('-p') || argv.includes('--print') // headless: an id after --resume is always an id
  // --ask shell,web (the permission switches to ask about) is told from the older --ask (ask about everything) by what follows it
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--ask' && /^(edit|readonly|shell|web|mcp)([,\s]+(edit|readonly|shell|web|mcp))*$/.test(argv[i + 1] ?? '')) argv[i] = '--ask-for'
  for (let i = 0; i < argv.length; i++) if (argv[i] === '-w' || argv[i] === '--worktree') argv[i] = '--worktree=' // a name only as --worktree=name
  // an id: a saved session's, or (headless) shaped like one: HeartCode's (20261028091723-f44o) or a UUID
  const idShaped = (x) => /^\d{14}-[a-z0-9]+$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
  for (let i = 0; i < argv.length; i++) if ((argv[i] === '--resume' || argv[i] === '-r') && /^([\w.-]{6,}|#?\d{1,6})$/.test(argv[i + 1] ?? '') && (isId(argv[i + 1]) || (print && idShaped(argv[i + 1])))) argv[i] = '--resume-id'
  const { values: f, positionals } = parseArgs({ args: argv, allowPositionals: true, options: CLI_OPTIONS })
  return { argv, f, positionals }
}

// Which kind of run the flags ask for: the full screen ('tui'), one task on a plain terminal ('task'),
// or a run that owns the terminal's input and output itself: headless (-p), an editor (--acp), `heart
// models`, `heart providers`, `heart config`, `heart settings`, `heart page` ('own').
export const SUBCOMMANDS = ['models', 'providers', 'config', 'settings']
export function runKind(f, positionals, argv, tty) {
  if (argv[0] === 'page' && argv.length === 2) return 'own'
  const headless = f.print || f['output-format'] || f['input-format'] === 'stream-json' || f.acp
  const sub = SUBCOMMANDS.includes(positionals[0]) && positionals.length <= 2
  if (headless || sub) return 'own'
  return !positionals.length && tty ? 'tui' : 'task'
}
