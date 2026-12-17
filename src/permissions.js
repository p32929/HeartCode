// What is asked before it's done, as switches: edit project files, read-only commands, other commands, web
// fetch and search, MCP tools, writing outside the project. The levels (all, commands, ask) are presets of
// them, today's behavior; a switch set by the user (in the settings, per project, or per run) is a change
// on top of the level. Plan mode blocks edits and commands before anything gets here.
// Values: 'allow' (never asked), 'ask'; outside also 'no' (not written at all, as before).
export const SWITCHES = [
  ['edit', 'edit project files'],
  ['readonly', 'run read-only commands'],
  ['shell', 'run other commands'],
  ['web', 'web fetch and search'],
  ['mcp', 'MCP tools'],
  ['outside', 'write outside the project'],
]
export const SWITCH_NAMES = SWITCHES.map(([k]) => k)
const ALLOW = { edit: 'allow', readonly: 'allow', shell: 'allow', web: 'allow', mcp: 'allow', outside: 'no' }
const COMMANDS = { ...ALLOW, readonly: 'ask', shell: 'ask', web: 'ask', mcp: 'ask' }
const ASK = { ...COMMANDS, edit: 'ask' }
export const LEVELS = { all: ALLOW, commands: COMMANDS, ask: ASK, plan: ASK }

// The kind a caller names (ui.confirm's second argument) → its switch
const KIND = { edit: 'edit', command: 'shell', readcmd: 'readonly', read: 'web', mcp: 'mcp', outside: 'outside' }

// The switches in force: the level's, then the user's changes
export const effective = (level, overrides = {}) => ({ ...(LEVELS[level] ?? ASK), ...overrides })

// Whether `kind` is asked about. setup (HeartCode's or git's own settings: they can run commands): asked
// except at level "all".
export function asks(level, overrides, kind) {
  if (kind === 'setup') return level !== 'all'
  return effective(level, overrides)[KIND[kind] ?? 'shell'] !== 'allow'
}

// HeartCode's own commands (a type checker after an edit, the project's dev server for a look): nobody to ask (a program
// drives it, -p or ACP) and other commands are not allowed: they don't run. In a person's session they run as before.
export const mayRunOwn = (ui) => !ui.noUser || !asks(ui.permission, ui.overrides, 'command')

// What a saved or typed value may hold: { name: 'allow' | 'ask' } (outside: 'no' too); throws what's wrong
export function checkSwitches(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('permission switches: an object like {"web": "ask"}')
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    if (!SWITCH_NAMES.includes(k)) throw new Error(`no permission switch "${k}" (${SWITCH_NAMES.join(', ')})`)
    if (!(val === 'allow' || val === 'ask' || (k === 'outside' && val === 'no'))) throw new Error(`${k}: allow or ask${k === 'outside' ? ' (or no)' : ''}`)
    out[k] = val
  }
  return out
}

// --allow edit,web --ask shell: a list of switch names each → { name: value }
export function fromLists(allow, ask) {
  const out = {}
  for (const [list, val] of [[allow, 'allow'], [ask, 'ask']]) {
    for (const k of String(list ?? '').split(/[\s,]+/).filter(Boolean)) {
      if (!SWITCH_NAMES.includes(k)) throw new Error(`no permission switch "${k}" (${SWITCH_NAMES.join(', ')})`)
      out[k] = val
    }
  }
  return out
}
