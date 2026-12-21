// What is asked before it's done, as switches: edit files, read-only commands, other commands, web
// fetch and search, MCP tools. Where a file is doesn't matter (any place but HeartCode's own folder). The levels (all, commands, ask) are presets of
// them, today's behavior; a switch set by the user (in the settings, per project, or per run) is a change
// on top of the level. Plan mode blocks edits and commands before anything gets here.
// Values: 'allow' (never asked), 'ask'. An older saved "outside" switch is ignored.
export const SWITCHES = [
  ['edit', 'edit project files'],
  ['readonly', 'run read-only commands'],
  ['shell', 'run other commands'],
  ['web', 'web fetch and search'],
  ['mcp', 'MCP tools'],
]
export const SWITCH_NAMES = SWITCHES.map(([k]) => k)
const ALLOW = { edit: 'allow', readonly: 'allow', shell: 'allow', web: 'allow', mcp: 'allow' }
const COMMANDS = { ...ALLOW, readonly: 'ask', shell: 'ask', web: 'ask', mcp: 'ask' }
const ASK = { ...COMMANDS, edit: 'ask' }
export const LEVELS = { all: ALLOW, commands: COMMANDS, ask: ASK, plan: ASK }

// The kind a caller names (ui.confirm's second argument) → its switch
const KIND = { edit: 'edit', command: 'shell', readcmd: 'readonly', read: 'web', mcp: 'mcp', outside: 'edit' }

// The switches in force: the level's, then the user's changes
export const effective = (level, overrides = {}) => (({ outside, ...o }) => ({ ...(LEVELS[level] ?? ASK), ...o }))(overrides ?? {})

// Whether `kind` is asked about. setup (HeartCode's or git's own settings: they can run commands): asked
// except at level "all".
export function asks(level, overrides, kind) {
  if (kind === 'setup') return level !== 'all'
  return effective(level, overrides)[KIND[kind] ?? 'shell'] !== 'allow'
}

// HeartCode's own commands (a type checker after an edit, the project's dev server for a look): nobody to ask (a program
// drives it, -p or ACP) and other commands are not allowed: they don't run. In a person's session they run as before.
export const mayRunOwn = (ui) => !ui.noUser || !asks(ui.permission, ui.overrides, 'command')

// What a saved or typed value may hold: { name: 'allow' | 'ask' }; throws what's wrong
export function checkSwitches(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('permission switches: an object like {"web": "ask"}')
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    if (k === 'outside') continue // the old "write outside the project" switch: gone, files anywhere are edits
    if (!SWITCH_NAMES.includes(k)) throw new Error(`no permission switch "${k}" (${SWITCH_NAMES.join(', ')})`)
    if (!(val === 'allow' || val === 'ask')) throw new Error(`${k}: allow or ask`)
    out[k] = val
  }
  return out
}

// --allow edit,web --ask shell: a list of switch names each → { name: value }
export function fromLists(allow, ask) {
  const out = {}
  for (const [list, val] of [[allow, 'allow'], [ask, 'ask']]) {
    for (const k of String(list ?? '').split(/[\s,]+/).filter((k) => k && k !== 'outside')) {
      if (!SWITCH_NAMES.includes(k)) throw new Error(`no permission switch "${k}" (${SWITCH_NAMES.join(', ')})`)
      out[k] = val
    }
  }
  return out
}
