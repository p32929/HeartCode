import readline from 'node:readline'
import { PassThrough } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { log, ownError } from './log.js'
import { asks } from './permissions.js'
import { HOME } from './config.js'
import { listen, transcribePcm, voiceProblem, engineOf } from './voice.js'
import { isMainThread, workerData } from 'node:worker_threads'

// in the engine's worker thread (src/engine.js) the terminal is the main thread's: it says whether it has colors
export const color = (isMainThread ? process.stdout.isTTY || Boolean(process.env.FORCE_COLOR) : Boolean(workerData?.color)) && !process.env.NO_COLOR
// 24-bit where the terminal says so, else the nearest of 256 (Terminal.app, xterm-256color), else 16.
const depth = !color ? 0 : /truecolor|24bit/i.test(process.env.COLORTERM ?? '') ? 3 : /256/.test(process.env.TERM ?? '') || process.env.TERM_PROGRAM === 'Apple_Terminal' ? 2 : 1
const to256 = ([r, g, b]) => {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return r < 8 ? 16 : r > 238 ? 231 : 232 + Math.round(((r - 8) / 247) * 23)
  return 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
// Each style switches itself off with its own code (not a full reset), so styles nest.
const sgr = (on, off) => (s) => (color ? `\x1b[${on}m${s}\x1b[${off}m` : String(s))
const fg = (hex, basic) => sgr(depth === 3 ? `38;2;${rgb(hex).join(';')}` : depth === 2 ? `38;5;${to256(rgb(hex))}` : basic, 39)
const bg = (hex, basic) => sgr(depth === 3 ? `48;2;${rgb(hex).join(';')}` : depth === 2 ? `48;5;${to256(rgb(hex))}` : basic, 49)

// Themes: a color per kind of thing, and four shades of white/grey for importance (the number is
// the 16-color fallback), and the background (none: the terminal's own). The settings page picks one;
// ~/.heart/theme.json changes any color on top of it: { "brand": "#ff6b9d", "background": "#101014" }
export const THEMES = {
  dark: {
    background: [null],
    bright: ['#f5f5f7', 97], // what the user typed, things to read first
    text: ['#d4d4d8', 39], // the model's answer
    muted: ['#9aa0aa', 37], // secondary: labels, descriptions, the spinner
    faint: ['#6b7280', 90], // hints, tool results, line numbers
    ghost: ['#3f4451', 90], // rules and borders
    brand: ['#ff6b9d', 35], // HeartCode's ♥: you (your messages), the selection marker
    accent: ['#7aa2f7', 34], // tool steps, headings
    info: ['#7dcfff', 36], // file paths, model names
    think: ['#8b8f99', 37], // the model's thinking
    running: ['#e0af68', 33], // what's at work: the spinner, a step running, a job at work
    job: ['#bb9af7', 35], // the orchestrator's jobs: ▸ Job #2, a job's number
    ok: ['#9ece6a', 32], // done
    warn: ['#e0af68', 33], // hand-overs (↻), warnings
    err: ['#ff5f6d', 31], // failed, errors (apart from the brand's pink)
    select: ['#2a2f3a', 47], // the highlighted row in menus and pickers (a background)
  },
  light: {
    background: ['#fafbfc', 107],
    bright: ['#1f2328', 30],
    text: ['#24292f', 39],
    muted: ['#57606a', 90],
    faint: ['#6e7781', 90],
    ghost: ['#c8ced6', 37],
    brand: ['#d6336c', 35],
    accent: ['#0969da', 34],
    info: ['#0b6e8a', 36],
    think: ['#6e7781', 90],
    running: ['#9a6700', 33],
    job: ['#8250df', 35],
    ok: ['#1a7f37', 32],
    warn: ['#9a6700', 33],
    err: ['#cf222e', 31],
    select: ['#dbe4f0', 47],
  },
  midnight: {
    background: ['#1a1b26', 40],
    bright: ['#e6e9f5', 97],
    text: ['#c0caf5', 39],
    muted: ['#9aa5ce', 37],
    faint: ['#636d96', 90],
    ghost: ['#343a55', 90],
    brand: ['#ff7ab2', 35],
    accent: ['#7aa2f7', 34],
    info: ['#7dcfff', 36],
    think: ['#a9b1d6', 37],
    running: ['#e0af68', 33],
    job: ['#bb9af7', 35],
    ok: ['#9ece6a', 32],
    warn: ['#e0af68', 33],
    err: ['#ff5f6d', 31],
    select: ['#2f3549', 47],
  },
  mono: Object.fromEntries(['bright', 'text', 'muted', 'faint', 'ghost', 'brand', 'accent', 'info', 'think', 'running', 'job', 'ok', 'warn', 'err', 'select'].map((k) => [k, [null, { bright: 1, faint: 2, ghost: 2, select: 7 }[k] ?? 39]])), // no colors, just bold and dim
}
export const c = { bold: sgr(1, 22), italic: sgr(3, 23) }
export let background = '' // the theme's background, as an escape sequence ('' = the terminal's)
let foreground = '' // and its text color, with it: the terminal's own may not show on it (light on a dark terminal)
// A row painted in the theme's background (and text color, where a style ends its own)
const paintBg = (t) => t.replace(/\x1b\[(0|39|49)?m/g, (m, n) => m + (n === '39' ? foreground : n === '49' ? background : background + foreground))
// Each palette color's opening sequence, to recolor what's already on screen (UI.recolor).
export const themeCodes = () => Object.fromEntries(Object.keys(THEMES.dark).filter((k) => k !== 'background').map((k) => [k, c[k]('\0').split('\0')[0]]))
export function setTheme(name = 'dark') {
  const own = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(HOME, 'theme.json'), 'utf8')) ?? {}
    } catch {
      return {}
    }
  })()
  const t = { ...(THEMES[name] ?? THEMES.dark) }
  for (const [k, v] of Object.entries(own)) if (t[k] && /^#[0-9a-f]{6}$/i.test(v)) t[k] = [v, t[k][1]]
  const [bgHex, bgBasic] = t.background ?? [null]
  delete t.background
  background = color && bgHex ? bg(bgHex, bgBasic)('\0').split('\0')[0] : ''
  foreground = background && t.text[0] ? fg(t.text[0], t.text[1])('\0').split('\0')[0] : ''
  for (const [k, [hex, basic]] of Object.entries(t)) {
    if (!hex) c[k] = k === 'select' ? sgr(7, 27) : basic === 1 ? sgr(1, 22) : basic === 2 ? sgr(2, 22) : (s) => String(s)
    else c[k] = (k === 'select' ? bg : fg)(hex, basic)
  }
  // Older names, used across the code base, mapped onto the palette.
  Object.assign(c, { dim: c.muted, cyan: c.info, magenta: c.brand, green: c.ok, red: c.err, yellow: c.warn, blue: c.accent })
  return THEMES[name] ? name : 'dark'
}
setTheme()

// keybindings.json: { "alt+g": "cycle_permissions", "alt+r": "/rewind", "shift+tab": "none" }.
// Actions: stop, send_first, send_all, queue_mode, cycle_permissions, newline, clear_input, scroll_up, scroll_down (a page),
// scroll_line_up, scroll_line_down (3 lines), scroll_top, scroll_bottom, prev_message, next_message, clear_queue, join_queue, voice, show_plan, background_log, new_tab,
// close_tab, next_tab, prev_tab, tab_1…tab_9, none (turns a
// built-in key off); anything else is sent as typed (a /command or a message). Ctrl+C stays Ctrl+C.
// A key as people read it ("alt+shift+down" → "Alt+Shift+↓")
const KEY_NAMES = { pageup: 'PgUp', pagedown: 'PgDn', up: '↑', down: '↓', left: '←', right: '→', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' }
// A text's last n rows at width w (its lines' spaces squeezed, long ones wrapped at spaces), the
// first starting with … when there was more before it: thinking shown in two rows, however long.
export function lastRows(text, w, n) {
  w = Math.max(4, w - 2) // room for the "… " in front
  const rows = String(text).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).flatMap((l) => l.match(new RegExp(`.{1,${w}}(\\s|$)|.{${w}}`, 'g')) ?? [l]).map((l) => l.trim()).filter(Boolean)
  const out = rows.slice(-n)
  if (rows.length > n) out[0] = `… ${out[0]}`
  return out
}
// The steps of a plan to show when only n fit: what's being done or stuck first, then what's next,
// then the last ones done; in the plan's order. The rest: a count, and the key that shows all of it.
export function planPick(todos, n = 3) {
  const rank = { in_progress: 0, stuck: 0, pending: 1, completed: 2 }
  const order = todos.map((t, i) => [t, i]).sort((a, b) => rank[a[0].status] - rank[b[0].status] || (a[0].status === 'completed' ? b[1] - a[1] : a[1] - b[1]))
  const keep = new Set(order.slice(0, n).map(([, i]) => i))
  return { shown: todos.filter((_, i) => keep.has(i)), hidden: todos.length - keep.size }
}
export const prettyKey = (k) => k.split('+').map((p) => KEY_NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+')
const CONTROL_KEYS = { '\x1c': 'ctrl+\\', '\x1d': 'ctrl+]', '\x1e': 'ctrl+^', '\x1f': 'ctrl+_', '\x1b,': 'alt+,', '\x1b.': 'alt+.' } // no name from readline
export const keyId = (key, s = '') => CONTROL_KEYS[key.sequence ?? s] ?? [key.ctrl && 'ctrl', key.meta && 'alt', key.shift && 'shift', key.name ?? s].filter(Boolean).join('+').toLowerCase()
// The built-in keys use Alt/Option, never Ctrl (the user's rule; Ctrl keys also clash with the shell and
// readline: Ctrl+N/P history, Ctrl+T transpose, Ctrl+Q flow-control, Ctrl+\ quit). Only Ctrl+C (stop)
// and Ctrl+D (quit) stay, the terminal's own. On macOS Terminal.app, Alt keys need "Use Option as Meta
// key" on (Settings → Profiles → Keyboard).
// While it works, Enter queues a message; Alt+S stops the answer and sends the first queued one,
// Alt+A all of them (as one message); Alt+M switches what goes when an answer is done (all or the
// next one). /voice records (Space in an empty box, or a key in keybindings.json); Alt+T, Alt+W,
// Alt+N/P, Alt+1…9: tabs; Shift+↑↓ and Alt+↑↓ scroll the conversation (as PgUp/PgDn and the mouse
// wheel do), Alt+Shift+↑↓ to its top and bottom, Alt+, and Alt+. to the message you sent before or after
// (Alt+[ ] would be Esc [ and Esc ], the start of the terminal's own sequences); Alt+O: all of the model's thinking, or its last lines;
// Alt+L: the whole plan.
// keybindings.json can move any of them.
export const DEFAULT_KEYS = { 'alt+l': 'show_plan', 'alt+o': 'show_jobs', 'alt+h': 'toggle_thinking', 'alt+h': 'toggle_thinking', 'alt+b': 'background_log', 'alt+s': 'send_first', 'alt+a': 'send_all', 'alt+m': 'queue_mode', 'shift+up': 'scroll_line_up', 'shift+down': 'scroll_line_down', 'alt+up': 'scroll_up', 'alt+down': 'scroll_down', 'alt+shift+up': 'scroll_top', 'alt+shift+down': 'scroll_bottom', 'alt+,': 'prev_message', 'alt+.': 'next_message', 'alt+x': 'clear_queue', 'alt+j': 'join_queue', 'alt+t': 'new_tab', 'alt+w': 'close_tab', 'alt+n': 'next_tab', 'alt+p': 'prev_tab', ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`alt+${n}`, `tab_${n}`])) }
export function loadKeys(file = path.join(HOME, 'keybindings.json')) {
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') log('keys', `${file}: ${e.message}`)
  }
  // "Ctrl+P", "ctrl-p", "esc" → "ctrl+p", "escape"
  return Object.fromEntries(Object.entries(raw?.bindings ?? raw ?? {}).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k.toLowerCase().replace(/\s+/g, '').replace(/-(?=.)/g, '+').replace(/\besc\b/, 'escape').replace(/\b(option|meta|cmd)\b/, 'alt').replace(/\benter\b/, 'return'), v.trim()]))
}

// mouse reports (SGR), with moves while a button is down (for selecting text)
const TH = '\u2064' // in front of the first line of the model's thinking, TB in front of the others (thinkBlock)
const TB = '\u2063'
const MOUSE_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1006h'
const MOUSE_OFF = '\x1b[?1006l\x1b[?1002l\x1b[?1000l'

export const overSsh = Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY || process.env.SSH_CLIENT)

// The system clipboard (pbcopy, clip, wl-copy, xclip, xsel); else the terminal's (OSC 52). Over SSH,
// the terminal's only: the system's would be the remote machine's, not the one you're at. OSC 52 has
// no answer and some terminals drop it (macOS Terminal), so 'osc' doesn't mean it got there.
export function copyText(text) {
  const tools = overSsh ? [] : process.platform === 'darwin' ? [['pbcopy']] : process.platform === 'win32' ? [['clip']] : [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '-b', '-i']]
  for (const [cmd, ...args] of tools) if (spawnSync(cmd, args, { input: text, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0) return 'system'
  process.stdout.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`)
  return 'osc'
}

// The system clipboard's text (pbpaste, PowerShell, wl-paste, xclip, xsel), or null (none, or over SSH).
export function clipboardText() {
  const tools = overSsh ? [] : process.platform === 'darwin' ? [['pbpaste']] : process.platform === 'win32' ? [['powershell', '-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw']] : [['wl-paste', '-n'], ['xclip', '-o', '-selection', 'clipboard'], ['xsel', '-b', '-o']]
  for (const [cmd, ...args] of tools) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] })
    if (r.status === 0) return r.stdout.replace(/\r\n?/g, '\n')
  }
  return null
}

// The cells from…to (columns, to excluded) of a colored line, shown reversed (a selection).
function highlight(line, from, to) {
  let col = 0
  let on = false
  let out = ''
  for (const [, esc, ch] of line.matchAll(/(\x1b\[[0-9;]*m)|([^\x1b])/gs)) {
    if (esc) {
      out += esc + (on && /^\x1b\[0?m$/.test(esc) ? '\x1b[7m' : '') // a reset inside keeps it reversed
      continue
    }
    if (!on && col >= from && col < to) (out += '\x1b[7m'), (on = true)
    if (on && col >= to) (out += '\x1b[27m'), (on = false)
    out += ch
    col += width(ch)
  }
  return out + (on ? '\x1b[27m' : '')
}

// The characters in columns from…to of plain text.
function sliceCols(text, from, to) {
  let col = 0
  let out = ''
  for (const ch of text) {
    if (col >= from && col < to) out += ch
    col += width(ch)
  }
  return out
}
const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const BEAT = [1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0] // the ♥ while it works, a frame (80 ms) each: lub, dub, rest

// 75000 → "1 minute 15 seconds"; the two biggest units: "5 hours 33 minutes", "2 days 3 hours"
export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const units = [['day', Math.floor(s / 86400)], ['hour', Math.floor(s / 3600) % 24], ['minute', Math.floor(s / 60) % 60], ['second', s % 60]]
  const first = units.findIndex(([, n]) => n)
  if (first < 0) return '0 seconds'
  return units.slice(first, first + 2).filter(([, n]) => n).map(([u, n]) => `${n} ${u}${n === 1 ? '' : 's'}`).join(' ')
}
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|\p{Emoji_Presentation}/u // ♥ © etc. are 1 cell; 😀 is 2

// "503 from https://…: {"error":{"message":"overloaded"}}" → "503 overloaded"
export function shortError(err) {
  if (!err.status) return err.message.replace(/\s+/g, ' ').slice(0, 120)
  const body = err.message.slice(err.message.indexOf(': ') + 2)
  let said = body
  try {
    const j = JSON.parse(body)
    said = j.error?.message ?? j.message ?? (typeof j.error === 'string' ? j.error : body)
  } catch {}
  return `${err.status} ${String(said).replace(/\s+/g, ' ')}`.trim().slice(0, 120)
}

// Terminals speaking the kitty keyboard protocol (HeartCode turns it on) or xterm's modifyOtherKeys
// report keys as CSI sequences that readline doesn't know. Back to the legacy bytes, except that
// Enter with any modifier (Shift, Ctrl, Alt, Cmd) becomes "\n": a new line in the input.
export function legacyKeys(text) {
  return text.replace(/\x1b\[(\d+)(?::\d+)*(?:;(\d+)(?::\d+)*)?u|\x1b\[27;(\d+);(\d+)~/g, (m, k1, m1, m2, k2) => {
    const code = Number(k1 ?? k2)
    const mods = Number(m1 ?? m2 ?? 1) - 1 // shift 1, alt 2, ctrl 4, super 8
    const [shift, alt, ctrl] = [mods & 1, mods & 2, mods & 4]
    if (code === 13) return mods ? '\n' : '\r'
    if (code === 9) return shift ? '\x1b[Z' : '\t'
    if (code === 27) return '\x1b'
    if (code === 127 || code === 8) return (alt ? '\x1b' : '') + (ctrl ? '\x17' : '\x7f')
    if (code < 32 || (code >= 0xe000 && code <= 0xf8ff) || code > 0x10ffff) return '' // keypad, F13+, …
    let ch = String.fromCodePoint(code)
    if (ctrl && /^[-/]$/.test(ch)) return '\x1f' // Ctrl+- / Ctrl+/ (and with Shift: Ctrl+_), as terminals send them
    if (ctrl && /^[a-z@[\\\]^_ ]$/i.test(ch)) ch = String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f)
    else if (shift) ch = ch.toUpperCase()
    return (alt ? '\x1b' : '') + ch
  })
}

// Alt (Option) with an arrow, Home, End, PgUp/PgDn, as some terminals send it, in the one form Node's
// readline reads as Alt: ESC before the key (macOS Terminal with "Use Option as Meta key": ESC ESC[B,
// ESC ESC[1;2B for Alt+Shift) and xterm's Meta modifier (ESC[1;10B) both lost the Alt, or split the key.
export const altKeys = (text) =>
  text
    .replace(/\x1b\x1b\[(\d+)?(?:;(\d+))?([A-DHF~])/g, (m, base, mod, end) => `\x1b[${base ?? '1'};${((Number(mod ?? 1) - 1) | 2) + 1}${end}`)
    .replace(/\x1b\[(\d+);(9|1[0-6])([A-DHF~])/g, (m, base, mod, end) => `\x1b[${base};${(((mod - 1) & 7) | 2) + 1}${end}`) // Meta (8) as Alt (2)

// The terminal's input, passed through legacyKeys and altKeys (holding back a sequence split across reads).
// Mouse reports (SGR, full screen turns them on) are taken out, to onMouse(button, x, y, released).
function keyStream(input, onMouse, onPaste) {
  const proxy = new PassThrough()
  proxy.isTTY = true
  proxy.setRawMode = (on) => input.setRawMode?.(on)
  proxy.on('pause', () => input.pause())
  proxy.on('resume', () => input.resume())
  const dec = new StringDecoder('utf8')
  let held = ''
  let timer
  const mouse = (m, b, x, y, end) => (onMouse?.(Number(b), Number(x), Number(y), end === 'm'), '')
  let marked = false // inside a paste the terminal marked (bracketed paste)
  let skip = null // the rest of a paste taken from the clipboard (clipPaste): dropped until its end
  const send = (text) => {
    // a report or paste mark that lost its ESC is put right (never typed into the input)
    text = text.replace(/(?<!\x1b)\[(20[01]~)/g, '\x1b[$1')
    text = altKeys(legacyKeys(text.replace(/\x1b?\[<(\d+);(\d+);(\d+)([Mm])/g, mouse)))
    if (skip) {
      clearTimeout(skip)
      const end = text.indexOf('\x1b[201~')
      if (end < 0) return (skip = setTimeout(() => (skip = null), 1000)) // ends with ESC[201~ (or 1 s of nothing)
      text = text.slice(end + 6)
      skip = null
    }
    if (!text) return
    const start = text.indexOf('\x1b[200~')
    if (start >= 0 && !text.includes('\x1b[201~', start)) {
      const clip = clipPaste(text.slice(start + 6))
      if (clip !== null && onPaste?.(clip)) {
        if (start) proxy.write(text.slice(0, start))
        skip = setTimeout(() => (skip = null), 1000)
        return
      }
    }
    const at = Math.max(text.lastIndexOf('\x1b[200~'), text.lastIndexOf('\x1b[201~'))
    if (at >= 0) marked = text.startsWith('\x1b[200~', at)
    // A paste the terminal didn't mark arrives as typed keys: a redraw each (megabytes to the terminal,
    // which froze it), and each line sent on its Enter. Several characters at once, no control key
    // among them, are a paste; a typed line with its Enter (a script typing) stays as it is.
    else if (!marked && text.length > 1 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) && !/^[^\r\n]*\r$/.test(text)) text = `\x1b[200~${text}\x1b[201~`
    proxy.write(text)
  }
  // bound to where it was made: a tab's keys are logged in that tab's log (src/log.js)
  input.on('data', AsyncLocalStorage.bind((d) => {
    clearTimeout(timer)
    let text = held + dec.write(d)
    // a sequence cut anywhere (even just its ESC) waits for the rest; a mouse report that never completes is dropped
    const part = /\x1b(?:\x1b)?(?:\[[<0-9;:]*)?$/.exec(text)
    held = part ? part[0] : ''
    if (part) {
      text = text.slice(0, part.index)
      timer = setTimeout(() => ((held = /^\x1b\[</.test(held) ? '' : held), send(held, (held = ''))), 50)
    }
    send(text)
  }))
  input.on('end', () => proxy.end())
  return proxy
}

// macOS Terminal passes a paste on 1 KB every 100 ms (16,000 lines: minutes), to any program. When one
// starts (`first`: what came after ESC[200~) and it is the clipboard's start, the clipboard is the paste:
// taken at once, and the slow rest is dropped as it comes. Returns the text, or null (elsewhere, or not it).
function clipPaste(first) {
  if (process.platform !== 'darwin' || process.env.TERM_PROGRAM !== 'Apple_Terminal') return null
  const clip = clipboardText()
  return clip && clip.startsWith(first.replace(/\r/g, '\n')) ? clip : null
}

// Where each character of the input goes on screen: rows of at most `cols` cells, the prompt
// first, later lines indented under it. Returns the rows (with the prompt's colors) and the
// cursor's row and column.
function layoutInput(prompt, line, cursor, cols) {
  const pw = width(prompt.replace(/\x1b\[[0-9;]*m/g, ''))
  const rows = [{ text: prompt, w: pw }]
  let cur = { row: 0, col: pw }
  const pad = ' '.repeat(Math.min(pw, cols - 1))
  for (let i = 0; i <= line.length; i++) {
    if (i === cursor) cur = { row: rows.length - 1, col: rows.at(-1).w }
    if (i === line.length) break
    const ch = String.fromCodePoint(line.codePointAt(i))
    if (ch.length === 2) i++
    if (ch === '\n') {
      rows.push({ text: pad, w: pad.length })
      continue
    }
    const shown = ch === '\t' ? '    ' : ch
    const w = width(shown)
    if (rows.at(-1).w + w > cols) rows.push({ text: '', w: 0 })
    rows.at(-1).text += shown
    rows.at(-1).w += w
  }
  if (cur.col >= cols) cur = { row: cur.row + 1, col: 0 }
  return { rows: rows.map((r) => r.text), cur }
}

export const width = (str) => {
  let w = 0
  for (const ch of str) w += WIDE.test(ch) ? 2 : 1
  return w
}

// The styles a piece of text leaves switched on: { fg, bg, bold, italic } (each a code or '').
function sgrState(state = {}, text) {
  const st = { ...state }
  for (const [, params] of text.matchAll(/\x1b\[([0-9;]*)m/g)) {
    const n = params.split(';')
    for (let i = 0; i < n.length; i++) {
      const v = Number(n[i] || 0)
      if (v === 0) Object.assign(st, { fg: '', bg: '', bold: '', italic: '' })
      else if (v === 38 || v === 48) {
        const len = n[i + 1] === '2' ? 5 : 3
        st[v === 38 ? 'fg' : 'bg'] = n.slice(i, i + len).join(';')
        i += len - 1
      } else if (v === 39) st.fg = ''
      else if (v === 49) st.bg = ''
      else if (v === 1) st.bold = '1'
      else if (v === 22) st.bold = ''
      else if (v === 3) st.italic = '3'
      else if (v === 23) st.italic = ''
      else if ((v >= 30 && v <= 37) || (v >= 90 && v <= 97)) st.fg = String(v)
    }
  }
  return st
}
const sgrPrefix = (st = {}) => [st.fg, st.bg, st.bold, st.italic].filter(Boolean).map((x) => `\x1b[${x}m`).join('')

const plainOf = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*m/g, '')

// Cuts a colored line to `cols` cells.
function fit(line, cols) {
  return wrapAnsi(line, cols)[0]
}

// The picker's rows for a filter: matching items under their group headers. pick.folded (a pick with
// fold): the groups shown shut, their header only (▸, with how many); typing shows every match (but
// the ones shut while that filter is typed: pick.filterShut).
function pickView(items, filter, pick = {}) {
  if (pick.grid) return gridView(items, filter)
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const shut = pick.folded ? (words.length ? pick.filterShut : pick.folded) : null // a filter: the groups shut while it's typed
  const rows = []
  let group
  for (const it of items) {
    const text = `${it.group ?? ''} ${it.label} ${it.desc ?? ''}`.toLowerCase()
    if (!words.every((w) => text.includes(w))) continue
    if (it.group && it.group !== group) {
      group = it.group
      const all = items.filter((x) => x.group === group)
      const ticked = pick.multi ? all.filter((x) => x.checked).length : 0
      rows.push({ header: true, group, fold: Boolean(pick.folded), value: pick.folded ? `${shut?.has(group) ? '▸' : '▾'} ${group}` : group, count: pick.folded ? `${all.length}${ticked === all.length ? ' · all ticked' : ticked ? ` · ${ticked} ticked` : ''}` : '' })
    }
    if (shut?.has(it.group)) continue
    rows.push({ value: it.checked === undefined ? it.label : `${it.checked ? '◉' : '○'} ${it.label}`, desc: it.desc, item: it })
  }
  return rows
}

// /select_model's screen (ui.selectModels): the three choices of the tab shown, then every model in your list's
// order, filtered by what's typed (provider, name, what it can do). Picking one never moves it: gridLines marks it.
function gridView(items, filter) {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((it) => it.radio || words.every((w) => `${it.group} ${it.label} ${it.desc ?? ''}`.toLowerCase().includes(w))).map((item) => ({ value: item.label, item }))
}

// /select_model's screen drawn, w × h: the mode; the tabs (each saying what's in force there); the tab's three
// choices; the search; the models (picked ones marked where they are: numbered in the order they take over, workers
// ✓), a window of them around the cursor; where it saves; the keys. → { lines, field (its row), page (list rows) }
const GRID_NAME = { orchestrators: 'Orchestrator', workers: 'Workers', session: 'Models' }
function gridLines(g, rows, sel, typed, w, h) {
  const k = g.role()
  const tabs = g.cols()
  const ordered = k !== 'workers'
  const inForce = g.choice[k] === 'choose'
  const ticks = g.ticks[k]
  const vis = (t) => width(plainOf(t))
  const pad = (t, n) => t + ' '.repeat(Math.max(0, n - vis(t)))
  const cut = (t, n) => (width(t) <= n ? t : n < 1 ? '' : `${[...t].slice(0, n - 1).join('')}…`) // plain text
  const right = (l, r) => (vis(l) + vis(r) + 2 <= w ? l + ' '.repeat(w - vis(l) - vis(r)) + r : l)
  // as many of the parts as fit in n cells; more: "+k more" says how many didn't (else they just go)
  const parts = (list, n, sep = ' · ', more = true) => {
    let out = ''
    for (let i = 0; i < list.length; i++) {
      const next = out ? out + sep + list[i] : list[i]
      const rest = list.length - i - 1
      if (vis(next) + (more && rest ? vis(` +${rest} more`) : 0) > n) return !out ? fit(next, n) : more ? out + c.faint(` +${list.length - i} more`) : out
      out = next
    }
    return out
  }
  const lit = (t) => c.select(pad(t, w)) // the cursor's row, lit across
  const radio = (on, t) => (on ? `${c.accent('●')} ${c.bright(c.bold(t))}` : `${c.faint('○')} ${c.muted(t)}`)
  // the mode (Tab), what it means
  const key = (t) => c.accent(c.bold(t)) // a key named on screen
  const mode = right(`${c.muted('Mode')}   ${radio(g.mode === 'orchestrator', 'Orchestrator')}    ${radio(g.mode === 'manual', 'Manual')}`, `${key('Alt+M')} ${c.faint('switches')}`)
  const means = g.mode === 'orchestrator' ? 'One model plans and checks; workers do the jobs.' : 'Your models answer in turn; the next takes over when one fails.'
  // the tabs, each with what's in force there (the other tab's too, at a glance); the one shown underlined
  const tabText = (r, full) => ` ${GRID_NAME[r]}${full ? `  ${g.short(r)}` : ''} `
  const full = vis(tabs.map((r) => tabText(r, true)).join('  ')) + 6 <= w
  let tabRow = ''
  let under = ''
  for (const r of tabs) {
    const t = tabText(r, full)
    const on = r === k
    const name = on ? c.accent(c.bold(GRID_NAME[r])) : c.muted(GRID_NAME[r])
    const body = ` ${name}${full ? `  ${on ? c.muted(g.short(r)) : c.faint(g.short(r))}` : ''} `
    tabRow += (on ? c.select(body) : body) + '  '
    under += (on ? c.accent('━'.repeat(width(t))) : c.ghost('─'.repeat(width(t)))) + c.ghost('──')
  }
  tabRow = right(tabRow, tabs.length > 1 ? `${key('Tab')} ${c.faint('switches')}` : '')
  under = under + c.ghost('─'.repeat(Math.max(0, w - vis(under))))
  // the three choices; the one in force ●
  const choiceRows = rows.filter((r) => r.item.radio)
  const lw = Math.max(...choiceRows.map((r) => width(g.label(k, r.item.radio))))
  const choices = choiceRows.map((r) => {
    const v = r.item.radio
    const on = g.choice[k] === v
    const cur = rows[sel] === r
    const room = w - 6 - lw - 3
    const names = ticks.map((key, i) => (ordered ? `${on ? c.accent(String(i + 1)) : c.faint(String(i + 1))} ${on ? c.text(g.nameOf(key)) : c.faint(g.nameOf(key))}` : on ? c.text(g.nameOf(key)) : c.faint(g.nameOf(key))))
    const desc = v === 'choose' && ticks.length ? parts(names, room, ordered ? '  ' : ', ') : (on ? c.muted : c.faint)(cut(g.says(k, v), room))
    const line = `${cur ? c.brand('❯') : ' '} ${on ? c.accent('●') : c.faint('○')} ${pad(on ? c.bright(c.bold(g.label(k, v))) : c.text(g.label(k, v)), lw)}   ${desc}`
    return cur ? lit(line) : line
  })
  // the search: what's typed (or what it searches), how many match
  const models = rows.filter((r) => !r.item.radio)
  const count = typed ? `${models.length} of ${g.total}` : `${g.total} models${inForce && ticks.length ? ` · ${ticks.length} picked` : ''}`
  const field = right(`${c.brand('›')} ${typed ? c.bright(cut(typed, w - vis(count) - 6)) : c.faint('Type to search: name, provider or what it can do')}`, c.faint(count))
  // the keys, said for the row the cursor is on (line 1: this row and the models shown; line 2: the screen)
  const it = rows[sel]?.item
  const at = it?.key ? ticks.indexOf(it.key) : -1
  const kv = (k2, t) => `${key(k2)} ${c.faint(t)}`
  const other = tabs.length > 1 ? tabs.find((r) => r !== k) : null
  const dirty = g.dirty()
  const pack = (list) => list.reduce((out, x) => (out.length && vis(out.at(-1) + '   ' + x) <= w ? (out[out.length - 1] += '   ' + x) : out.push(vis(x) > w ? fit(x, w) : x), out), []) // as many to a row as fit, the rest on the next
  const keys = g.saved ? [c.ok(c.bold('✓ Saved for this project')), ''] : [
    ...pack([
      ...(it?.radio ? (g.choice[k] === it.radio ? [c.faint('↑↓ move')] : [kv('Enter', `choose "${g.label(k, it.radio)}"`)]) : it?.key ? [`${key('Enter')} ${c.faint(at >= 0 ? 'unpick' : 'pick')} ${c.text(cut(it.label, 28))}`] : []),
      ...(ordered && at >= 0 && ticks.length > 1 ? [kv('Alt+↑↓', 'earlier/later')] : []),
      kv('Alt+A', `pick all ${typed ? `${models.length} shown` : g.total}`),
      kv('Alt+N', `unpick all${typed ? ' shown' : ''}`),
    ]),
    ...pack([
      ...(other ? [kv('Tab', `${GRID_NAME[other]} tab`)] : []),
      kv('Alt+M', `${g.mode === 'orchestrator' ? 'manual' : 'orchestrator'} mode`),
      kv('Alt+S', dirty ? 'save changes' : 'save'),
      kv('Esc', typed ? 'clear search' : dirty ? 'discard changes' : 'close'),
    ]),
  ]
  const where = c.faint(cut('For this project only. Every project: /settings → Mode & workers', w))
  // the rows around them give way first on a short screen: blank lines, then what the mode means
  const fixed = 1 + 2 + choices.length + 2 + 1 + keys.length // mode, tabs, choices, field + rule, where, keys
  const spare = h - fixed - 6 // at least ~6 models in sight
  const gap = spare >= 4
  const lines = [mode, ...(spare >= 5 ? [c.faint(`         ${cut(means, w - 9)}`)] : []), ...(gap ? [''] : []), tabRow, under, ...(gap ? [''] : []), ...choices, ...(spare >= 2 ? [''] : []), field]
  const fieldAt = lines.length - 1
  lines.push(c.ghost('─'.repeat(w)))
  const tail = [...(spare >= 3 ? [''] : []), where, ...keys]
  const room = Math.max(1, h - lines.length - tail.length)
  // the models: a window that keeps the cursor in sight, moved only as far as it must
  const n = models.length
  const si = models.indexOf(rows[sel])
  const win = (t) => Math.max(1, room - (t > 0 ? 1 : 0) - (t + room - (t > 0 ? 1 : 0) < n ? 1 : 0))
  let first = Math.max(0, Math.min(g.top ?? 0, n - 1))
  if (si >= 0) {
    if (si < first) first = si
    while (si >= first + win(first)) first++
  }
  while (first > 0 && first - 1 + win(first - 1) >= n) first--
  g.top = first
  const provW = Math.min(16, Math.max(0, ...g.models.map((m) => width(m.provider))))
  const names = g.models.map((m) => width(m.model)).sort((a, b) => a - b)
  const nameMax = Math.max(16, names[Math.floor(names.length * 0.9)] ?? 0) // most names whole; the few longest cut (…)
  const nameW = Math.max(10, Math.min(nameMax, w - 6 - provW - 2 - 14))
  const descW = w - 6 - nameW - 2 - provW - 2
  const list = !n
    ? [c.faint(`  Nothing matches "${typed}". Backspace to search again.`)]
    : models.slice(first, first + win(first)).map((r) => {
        const it = r.item
        const at = ticks.indexOf(it.key)
        const cur = rows[sel] === r
        const mark = at < 0 ? '  ' : ordered ? String(at + 1).padStart(2) : ' ✓'
        const desc = descW >= 8 ? parts([...(it.using ? [c.ok('answering now')] : []), ...String(it.desc ?? '').split(' · ').filter(Boolean).map((x) => c.faint(x))], descW, c.faint(' · '), false) : ''
        const name = pad(at >= 0 && inForce ? c.bright(c.bold(cut(it.label, nameW))) : c.text(cut(it.label, nameW)), nameW)
        const line = `${cur ? c.brand('❯') : ' '} ${at >= 0 ? (inForce ? c.accent(c.bold(mark)) : c.faint(mark)) : mark}  ${name}  ${pad(c.muted(cut(it.group, provW)), provW)}  ${desc}`
        return cur ? lit(line) : line
      })
  if (n && first > 0) list.unshift(c.faint(`  ↑ ${first} more`))
  if (n && first + win(first) < n) list.push(c.faint(`  ↓ ${n - first - win(first)} more`))
  while (list.length < room) list.push('')
  return { lines: [...lines, ...list, ...tail], field: fieldAt, page: win(first) }
}

// Splits one line into screen rows of at most `cols` cells, keeping colors across the breaks.
export function wrapAnsi(line, cols) {
  const rows = []
  let row = ''
  let width = 0
  let style = ''
  const sgr = /\x1b\[[0-9;]*m/y // any length: 24-bit colors are ~19 characters
  for (let i = 0; i < line.length; ) {
    sgr.lastIndex = i
    const esc = sgr.exec(line)
    if (esc) {
      row += esc[0]
      style = esc[0] === '\x1b[0m' ? '' : style + esc[0]
      i += esc[0].length
      continue
    }
    const ch = String.fromCodePoint(line.codePointAt(i))
    const w = WIDE.test(ch) ? 2 : ch === '\t' ? 4 : 1
    if (width + w > cols) {
      rows.push(row + (style ? '\x1b[0m' : ''))
      row = style
      width = 0
    }
    row += ch === '\t' ? '    ' : ch
    width += w
    i += ch.length
  }
  rows.push(row)
  return rows
}

// wrapAnsi at spaces: a word moves to the next row whole (one longer than a row is still cut);
// hang: the rows after the first indented by that many cells
export function wrapWords(line, cols, hang = 0) {
  const width = (x) => x.replace(/\x1b\[[0-9;]*m/g, '').length
  const rows = []
  let row = ''
  for (const word of line.split(/(?<= )/)) {
    if (width(row.trim()) && width(row + word.trimEnd()) > (rows.length ? cols - hang : cols)) {
      const style = (row.match(/\x1b\[[0-9;]*m/g) ?? []).reduce((st, e) => (e === '\x1b[0m' ? '' : st + e), '') // colors still on: carried to the next row
      rows.push(row.trimEnd() + (style ? '\x1b[0m' : ''))
      row = style
    }
    row += word
  }
  rows.push(row)
  const pad = ' '.repeat(hang)
  return rows.flatMap((r, i) => {
    const [head, ...more] = wrapAnsi(r, i ? cols - hang : cols)
    return [i ? pad + head : head, ...(more.length ? wrapAnsi(more.join(''), cols - hang).map((x) => pad + x) : [])]
  })
}

// wrapWords with a hanging indent: wrapped rows go under the text, not back to column 0 (after a
// marker like "! ", "● ", "⎿ ", or a two-column line's description column)
export function wrapHang(line, cols) {
  const plain = line.replace(/\x1b\[[0-9;]*m/g, '')
  if (width(plain) <= cols) return [line]
  const m = /^\s*(?:[^\w\s]{1,2}|\d{1,3}[.)]) (?=\S)/.exec(plain) ?? /^\s*\S.*?\S {2,}(?=\S)/.exec(plain) ?? /^\s*/.exec(plain)
  const hang = width(m[0])
  return wrapWords(line, cols, hang < cols * 0.6 ? hang : 0)
}

// "a · b · c" on as many rows as it needs, broken between its parts (never inside one)
export function wrapParts(line, cols, sep = ' · ') {
  const vis = (x) => width(x.replace(/\x1b\[[0-9;]*m/g, ''))
  return line.split(sep).reduce((rows, k) => (rows.length && vis(rows.at(-1) + sep + k) <= cols ? (rows[rows.length - 1] += sep + k) : rows.push(k), rows), [])
}

// 4000 → "4s", 75000 → "1m 15s", 2h 3m: a clock that fits on a busy line
// a step's line says what it does, in words (the tools' own names stay the model's)
// steps of these kinds in a row are one entry: [verb, one, many, while running]
const ONE = { lines: 'line', matches: 'match', entries: 'entry', results: 'result', files: 'file' }
const GROUPS = { read_file: ['Read', 'file', 'files', 'reading'], search: ['Searched', 'time', 'times', 'searching'], list_files: ['Listed', 'folder', 'folders', 'listing'], web_fetch: ['Fetched', 'page', 'pages', 'fetching'], web_search: ['Searched the web', 'time', 'times', 'searching'] }
// Text for the screen: colors (SGR) only. Every other escape sequence and control character goes: an
// OSC 52 in a file the model printed would set your clipboard, a title or a link could hide a URL,
// cursor moves could draw over the screen.
// A command you ran while a task works (/select_model, Alt+W…): what it asks and says is yours, not the
// task's: no "waiting for you" notification, nothing left in the conversation (bin/heartcode.js onNow)
export const ownAsk = new AsyncLocalStorage()

export const safeText = (t) => String(t).replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '').replace(/\x1b(?!\[[0-9;]*m)|[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f\x9b]/g, '')
export const STEP_NAMES = { read_file: 'Read', write_file: 'Write', edit_file: 'Edit', run: 'Run', run_command: 'Run', 'run in background': 'Run in background', search: 'Search', list_files: 'List', web_fetch: 'Fetch', web_search: 'Web search', browser: 'Browser', todo: 'Plan', agent: 'Helper', ask_user: 'Ask', changes: 'Changes', find_command: 'Find command', lsp: 'Code check', mcp: 'Tool', memory: 'Memory', skill: 'Skill', guide: 'Guide', background: 'Background', batch: 'Batch', done: 'Done' }

const short = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`
}

// A file dropped on the terminal arrives as text: "\ "-escaped (Terminal), quoted or plain. When the whole
// paste is existing files or folders, they become '…' each, a space after the last; else undefined.
export function droppedPaths(text) {
  const parts = text.trim().match(/(?:'[^']*'|"[^"]*"|\\.|[^ \t\r\n'"\\])+/g) // only ASCII blanks split: macOS names hold U+202F (" PM.png")
  if (!parts || parts.join(' ').length > 4000) return
  const files = parts.map((p) => p.replace(/'([^']*)'|"([^"]*)"|\\([ !"#$&'()*,;<=>?@[\]^`{|}~])/g, (m, a, b, c) => a ?? b ?? c ?? m))
  if (!files.every((f) => (path.isAbsolute(f) || f.startsWith('~/')) && fs.existsSync(f.replace(/^~(?=\/)/, os.homedir())))) return
  return files.map((f) => (f.includes("'") ? `"${f}"` : `'${f}'`)).join(' ') + ' '
}

// Streams text as an indented, word-wrapped block: "<marker>first line\n  next line".
// Leading/trailing blank lines are dropped; runs of blank lines collapse to one.

export class Block {
  constructor(write, { marker = '  ', markerStyle = (x) => x, style = (x) => x, width = (process.stdout.columns || 100) - 1 } = {}) {
    Object.assign(this, { write, marker, markerStyle, style, width: Math.max(20, width) })
    this.indent = ' '.repeat(marker.length)
    this.hang = '' // more indent for a wrapped line (a list item's text)
    this.col = 0
    this.started = false
    this.newlines = 0
  }
  push(text, style = this.style) {
    let out = ''
    for (const ch of text) {
      if (ch === '\r') continue
      if (ch === '\n') {
        if (this.started) this.newlines++
        continue
      }
      if (!this.started) {
        if (ch === ' ' || ch === '\t') continue
        this.write(this.markerStyle(this.marker))
        this.col = this.marker.length
        this.started = true
      } else if (this.newlines) {
        out += '\n'.repeat(Math.min(this.newlines, 2)) + this.indent
        this.col = this.indent.length
        this.newlines = 0
      } else if (!this.nowrap && (this.col >= this.width || (ch === ' ' && this.col >= this.width - 12))) {
        out += '\n' + this.indent + this.hang
        this.col = this.indent.length + this.hang.length
        if (ch === ' ') continue
      }
      out += ch
      this.col++
    }
    if (out) this.write(out.split('\n').map((l) => l && style(l)).join('\n')) // styled per row, so a row's colors stand alone
  }
  end() {
    if (this.started && !this.ended) this.write('\n')
    this.ended = true
  }
}

// The model's Markdown, drawn as it streams in: headings, lists, quotes, code blocks (with a gutter),
// tables (in columns: held back until the table ends), rules, **bold**, *italic* and `code`. Into a
// Block (which wraps); held back only while a line's start or a "*" could still be a marker. Links
// stay as written.
export class Markdown {
  constructor(block, base = (x) => x) {
    Object.assign(this, { block, base, buf: '', sol: true, fence: false, bold: false, ital: false, code: false, line: null, prev: ' ' })
  }
  push(t) {
    this.buf += t
    this.#run(false)
  }
  end() {
    this.#run(true)
    this.block.end()
  }
  #style() {
    let f = this.line ?? this.base
    if (this.code || this.fence) return c.info
    if (this.bold) f = ((g) => (x) => c.bold(c.bright(g(x))))(f)
    if (this.ital) f = ((g) => (x) => c.italic(g(x)))(f)
    return f
  }
  #out(x, style = this.#style()) {
    if (x) this.block.push(x, style)
  }
  // a line's start: what kind of line it is (false: not known yet)
  #lineStart(s, final) {
    const nl = s.indexOf('\n')
    const head = nl < 0 ? s : s.slice(0, nl)
    const whole = nl >= 0 || final
    if (!whole && /^\s*(#{0,6}|[-*+_]|\d{1,3}[.)]?|>|`{1,2}|([-*_]\s*){1,}|```.*)$/.test(head)) return false // could still be a marker
    const b = this.block
    b.hang = ''
    this.line = null
    if (/^\s*```/.test(head)) {
      this.fence = !this.fence
      return nl < 0 ? s.length : nl + 1 // the fence line itself isn't shown
    }
    if (this.fence) {
      b.hang = '  '
      this.#out('│ ', c.ghost) // code, set apart from the prose
      return 0
    }
    if (whole && /^\s*([-*_])(\s*\1){2,}\s*$/.test(head)) {
      this.#out('─'.repeat(Math.min(40, b.width - b.indent.length)), c.ghost)
      return head.length
    }
    let m
    if ((m = /^(#{1,6})\s+/.exec(head))) {
      this.line = (x) => c.bold(c.bright(x))
      return m[0].length
    }
    if ((m = /^(\s*)[-*+]\s+/.exec(head))) {
      b.hang = m[1] + '  '
      this.#out(m[1] + '• ', c.accent)
      return m[0].length
    }
    if ((m = /^(\s*)(\d{1,3})[.)]\s+/.exec(head))) {
      b.hang = m[1] + ' '.repeat(m[2].length + 2)
      this.#out(`${m[1]}${m[2]}. `, c.accent)
      return m[0].length
    }
    if ((m = /^\s*>\s?/.exec(head))) {
      b.hang = '  '
      this.line = (x) => c.faint(c.italic(x))
      this.#out('▎ ', c.accent) // a quote: not the code gutter's │
      return m[0].length
    }
    return 0
  }
  // A table ("| a | b |" rows, "|---|" under the head): once it has ended (false: not yet), drawn
  // in columns fitted to the width, the head bold, a rule under it. Returns how much of s it took.
  #table(s, final) {
    const lines = []
    let at = 0
    for (;;) {
      const nl = s.indexOf('\n', at)
      if (nl < 0) {
        const rest = s.slice(at)
        if (/^[ \t]*[^ \t|]/.test(rest)) break // the next line isn't a row: the table is over
        if (!final) return false // a row still coming, or the table may go on
        if (rest.trim()) lines.push(rest), (at = s.length)
        break
      }
      const line = s.slice(at, nl)
      if (!/^[ \t]*\|/.test(line)) break
      lines.push(line)
      at = nl + 1
    }
    const sep = (l) => /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/.test(l)
    const b = this.block
    if (!lines.some(sep)) {
      for (const l of lines) this.#out(l + '\n', this.base) // not a table after all: as written
      return at
    }
    const strip = (t) => t.replace(/\*\*|__|`/g, '').trim()
    const rows = lines.filter((l) => !sep(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map(strip))
    const n = Math.max(...rows.map((r) => r.length))
    const wide = [...Array(n)].map((_, k) => Math.max(1, ...rows.map((r) => width(r[k] ?? ''))))
    const room = b.width - b.indent.length - 3 * (n - 1)
    while (wide.reduce((x, y) => x + y, 0) > room && Math.max(...wide) > 3) wide[wide.indexOf(Math.max(...wide))]-- // too wide: the widest columns give way
    const cell = (t, w) => (width(t) > w ? `${sliceCols(t, 0, w - 1)}…` : t + ' '.repeat(w - width(t)))
    b.nowrap = true
    rows.forEach((r, i) => {
      wide.forEach((w, k) => {
        if (k) this.#out(' │ ', c.ghost)
        const t = k === n - 1 ? cell(r[k] ?? '', w).trimEnd() : cell(r[k] ?? '', w)
        this.#out(t || ' ', i ? this.base : (x) => c.bold(c.bright(x)))
      })
      this.#out('\n')
      if (!i) this.#out(wide.map((w) => '─'.repeat(w)).join('─┼─') + '\n', c.ghost)
    })
    b.nowrap = false
    return at
  }
  #run(final) {
    let s = this.buf
    let text = ''
    const flush = () => (this.#out(text), (text = ''))
    let i = 0
    while (i < s.length) {
      if (this.sol && !this.fence && /^[ \t]*\|/.test(s.slice(i, i + 40))) {
        const n = this.#table(s.slice(i), final)
        if (n === false) break
        i += n
        continue
      }
      if (this.sol) {
        const n = this.#lineStart(s.slice(i), final)
        if (n === false) break
        this.sol = n > 0 && s[i + n - 1] === '\n' // a fence line, taken whole: the next line starts next
        i += n
        continue
      }
      const ch = s[i]
      if (ch === '\n') {
        text += ch
        flush()
        Object.assign(this, { sol: true, bold: false, ital: false, code: false, line: null, prev: ' ' })
        i++
        continue
      }
      if (this.fence) {
        text += ch
        i++
        continue
      }
      if (ch === '\\' && /[*_`\\#>-]/.test(s[i + 1] ?? '')) {
        text += s[i + 1]
        this.prev = s[i + 1]
        i += 2
        continue
      }
      if (ch === '`') {
        flush()
        this.code = !this.code
        this.prev = ch
        i++
        continue
      }
      if (!this.code && (ch === '*' || ch === '_')) {
        if (i + 1 >= s.length && !final) break // "*" or "**"? wait for the next character
        const next = s[i + 1] ?? ' '
        if (next === ch) {
          // ** always; __ only around words (not snake__case)
          const after = s[i + 2] ?? ' '
          if (ch === '*' || (this.bold ? !/\w/.test(after) : !/\w/.test(this.prev))) {
            flush()
            this.bold = !this.bold
            this.prev = ch
            i += 2
            continue
          }
        } else if (ch === '*' && (this.ital ? !/\s/.test(this.prev) : /[\s(]/.test(this.prev) && !/\s/.test(next))) {
          flush()
          this.ital = !this.ital
          this.prev = ch
          i++
          continue
        }
      }
      text += ch
      this.prev = ch
      i++
    }
    flush()
    this.buf = s.slice(i) // what's held back
  }
}

// Screen lines saved before answers were drawn as Markdown (older sessions and tabs): the answer's
// and the thinking's own text (not tool output, not code) gets its **bold**, `code`, # headings and
// - bullets drawn now. Already drawn lines have none of these left in that color.
export function markdownRows(lines) {
  const fgOf = (f) => /^\x1b\[(38;[0-9;]*)m/.exec(f('x'))?.[1]
  const base = new Set([fgOf(c.text), fgOf(c.think)].filter(Boolean))
  const info = fgOf(c.info)
  if (!base.size) return lines
  let bold = false
  let fence = false
  return lines.map((line) => {
    const plain = line.replace(/\x1b\[[0-9;]*m/g, '')
    if (!plain.trim()) return (bold = false), line
    if (/^[●\s]*```/.test(plain)) return (fence = !fence), line
    if (fence) return line
    if (!bold && !/[`*#+-]/.test(plain)) return line // nothing below would change it (most lines: resuming a long chat was slow)
    const toks = [...line.matchAll(/(\x1b\[[0-9;]*m)|([^\x1b])/gs)]
    const vis = toks.filter((t) => t[2]).map((t) => t[2])
    let fg = ''
    let start = true
    let code = false
    let skip = 0
    let k = -1
    let out = bold ? '\x1b[1m' : ''
    for (const [, esc, ch] of toks) {
      if (esc) {
        const m = /^\x1b\[(38;[0-9;]*|39)m$/.exec(esc)
        if (m) fg = m[1] === '39' ? '' : m[1]
        out += code && m ? `\x1b[${info}m` : esc
        continue
      }
      k++
      if (!base.has(fg) || !info) {
        out += ch
        continue
      }
      if (skip) {
        skip--
        continue
      }
      if (start && ch !== ' ') {
        start = false
        const hashes = /^#{1,6} /.exec(vis.slice(k, k + 7).join(''))
        if (hashes) {
          skip = hashes[0].length - 1
          out += '\x1b[1m'
          continue
        }
        if ('-*+'.includes(ch) && vis[k + 1] === ' ') {
          out += '•'
          continue
        }
      }
      if (ch === '`') {
        code = !code
        out += `\x1b[${code ? info : fg}m`
        continue
      }
      if (!code && ch === '*' && vis[k + 1] === '*') {
        bold = !bold
        out += bold ? '\x1b[1m' : '\x1b[22m'
        skip = 1
        continue
      }
      out += ch
    }
    return out
  })
}

// A model as people read it: its provider first ("local/qwen4-35b-a3b"), a long one cut in the middle
// (the start and the end tell models apart): "local/qwen4-35b-a3b-unc…ed-nvfp4"
export const modelName = (provider, model, max = 34) => {
  const s = provider ? `${provider}/${model ?? ''}` : String(model ?? '')
  return s.length > max ? `${s.slice(0, max - 11)}…${s.slice(-10)}` : s
}

const MENU_ROWS = 8
const INPUT_ROWS = 10 // the input box shows at most this many rows; the rules say what's hidden
const FIELD_ROWS = 3 // what's typed inside a question's dialog (a filter, an answer): the dialog's room is small

// Best matches first: the exact name, then names starting with it, then a word of the name
// starting with it (/mcp → /login_mcp), then anywhere in it, then starts of its words in order
// (/sm or /semo → /select_model). A leading "/" doesn't count.
export function rank(items, typed, key = (x) => x.value) {
  const t = typed.toLowerCase().replace(/^\//, '')
  // t split into prefixes of the words, in order (words may be skipped)
  const initials = (words, t) => !t || words.some((w, i) => [...Array(Math.min(w.length, t.length))].some((_, n) => w.startsWith(t.slice(0, n + 1)) && initials(words.slice(i + 1), t.slice(n + 1))))
  const score = (x) => {
    const k = key(x).toLowerCase().replace(/^\//, '')
    const words = k.split(/[_\-./\s:]+/).filter(Boolean)
    if (k === t) return 0
    if (k.startsWith(t)) return 1
    if (words.some((w) => w.startsWith(t))) return 2
    if (k.includes(t)) return 3
    return t.length > 1 && words.length > 1 && initials(words, t) ? 4 : -1
  }
  return items
    .map((x, i) => ({ x, i, s: score(x) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i) // same score: keep the list's order
    .map((r) => r.x)
}

// What runs without asking. Shift+Tab cycles through them.
export const PERMISSIONS = [
  ['all', 'do everything without asking'],
  ['commands', 'apply edits; ask before running commands'],
  ['ask', 'ask before every edit and command'],
  ['plan', 'plan first: look around without changing anything, then approve the plan'],
]

let drewLast = null // the UI (tab) that last drew the screen: only its own last frame can be diffed against
let drewAt = null // the tab whose frame lastFrame is (another tab drawing in between: it's no longer on screen)
export class UI {
  constructor({ yes = false, input = process.stdin, output = process.stdout } = {}) {
    this.permission = yes ? 'all' : 'ask' // see PERMISSIONS
    this.onPermission = null
    this.overrides = {} // permission switches the user changed (permissions.js)
    this.onEscape = null // Esc while a task runs // called when the user switches mode (Shift+Tab or "don't ask again")
    this.input = input
    this.out = output
    this.queue = []
    this.histAt = -1 // going through earlier messages with ↑/↓ (-1: not); set from the start: keys come before the first prompt
    this.draft = '' // what was typed when that began
    this.ahead = [] // messages typed (and sent with Enter) while HeartCode was working
    this.isCommand = (l) => l.startsWith('/') // the app's: only real commands (a path like /Users/… is a message)
    this.keys = { ...DEFAULT_KEYS, ...loadKeys() }
    this.waiters = []
    this.freed = [] // asks waiting for the one on screen (a command's picker beside a task's question)
    this.closed = false
    this.rl = null
    this.onInterrupt = null
    this.timer = null
    this.label = ''
    this.tail = ''
    // suggest(line, cursor) → [{ value, desc, start, end, space, insertOnly }] for the menu under the prompt
    this.suggest = null
    this.status = null // () → the status bar line (full screen only)
    this.header = null // (cols) → lines pinned to the top (full screen only)
    this.menu = { on: false, items: [], sel: 0, off: null }
    this.full = false
    this.log = [''] // full-screen transcript, one entry per line
    this.scroll = 0
    this.asking = false
    this.frame = 0
    this.dialog = null // a box over the screen (the background commands' logs)
    this.waitingFor = null // () → the model a request waits on (the app's), for "waiting for <model>"
    this.helpers = new Map() // helpers at work (agent.js): label → { model, what it's doing now }, shown under the spinner
    this.jobs = new Map() // the orchestrator's jobs at work (orchestrator.js): number → its record, a live line each above the input
  }

  // A dialog: a box in the middle, 70% of the screen each way, the conversation going on around it;
  // drawn again twice a second while it's open. { title, draw(w, h) → lines, key?(key), click?(col, row),
  // close?(), toggle?: the key action that closes it too }. While it's open every key is its own (Ctrl+C
  // aside); Esc, or a click outside it, closes it.
  setDialog(dialog) {
    const was = this.dialog
    this.dialog = dialog
    clearInterval(this.dialogTimer)
    this.dialogTimer = dialog ? setInterval(() => this.render(), 500) : null
    this.dialogTimer?.unref()
    if (was && was !== dialog) was.close?.()
    this.render()
  }
  // a question's long text moved by n lines (drawn in #question, which keeps it in range)
  #scrollText(n) {
    const p = this.menu.pick
    p.textTop = Math.max(0, Math.min((p.textTop ?? 0) + n, p.textMax))
    this.render()
  }
  // Text to read (a command's answer: /help, /context, /diff…) in a dialog: ↑/↓, PgUp/PgDn, Home/End
  // and the wheel scroll it, Esc closes it (and toggle: a key's action, as the key that opened it).
  // Without the full screen: printed.
  showText(title, text, toggle) {
    if (!this.full) return this.print(text)
    const all = String(text).split('\n')
    let top = 0
    let page = 10
    let total = 0
    this.setDialog({
      title,
      toggle,
      key: (key) => {
        const by = { up: key.wheel ? -3 : -1, down: key.wheel ? 3 : 1, pageup: -page, pagedown: page, home: -1e9, end: 1e9 }[key.name]
        if (by) top = Math.max(0, Math.min(top + by, total - page))
      },
      draw: (w, h) => {
        const rows = all.flatMap((l) => wrapHang(l, w)) // a two-column line's description wraps under itself
        total = rows.length
        const foot = (p) => wrapParts(`${total > p ? `${top + 1}–${Math.min(total, top + p)} of ${total} lines · ↑/↓ PgUp/PgDn scroll · ` : ''}Esc close`, w)
        page = h - 1 - foot(h - 2).length
        top = Math.max(0, Math.min(top, total - page))
        return [...rows.slice(top, top + page), '', ...foot(page).map((r) => c.faint(r))]
      },
    })
  }

  // where it is: { x, y, w, h } (screen cells, from 0; the inside, without the border); 70% of the
  // screen, 90% of a small one (a narrow one: long names on fewer rows); wide: 90% (a screen of its own)
  #dialogBox(cols, rows, wide = false) {
    const w = wide ? Math.min(cols, Math.max(30, Math.floor(cols * 0.92)), 140) : Math.max(30, Math.floor(cols * (cols < 100 ? 0.9 : 0.7)))
    const h = Math.max(8, Math.floor(rows * (wide || rows < 40 ? 0.9 : 0.7)))
    return { x: Math.floor((cols - w) / 2) + 1, y: Math.floor((rows - h) / 2) + 1, w: Math.min(w, cols) - 2, h: Math.min(h, rows) - 2 }
  }
  // d: { title, lines(w, h) → lines (at most h), fill?: always 70% tall too (a log), cursor?(w) →
  // { row, col } in the lines (else hidden) }. The box is 70% of the screen wide, as tall as what's in
  // it (70% at most), in the middle, with a margin inside.
  #drawDialog(cols, rows, d) {
    const PX = 2 // the margin inside: columns each side
    const PY = 1 // and rows above and below
    const max = this.#dialogBox(cols, rows, d.wide)
    const name = String(d.title ?? '')
    const iwMax = max.w - 2 * PX
    const w = iwMax
    const lines = d.lines(w, max.h - 2 * PY).slice(0, max.h - 2 * PY)
    const h = d.fill ? max.h - 2 * PY : lines.length
    const W = w + 2 * PX
    const x = Math.floor((cols - W - 2) / 2) + 1
    const y = Math.floor((rows - h - 2 * PY - 2) / 2) + 1
    this.dialogAt = { x, y, W, H: h + 2 * PY, cx: x + 1 + PX, cy: y + 1 + PY } // for the mouse (screen cells, from 1)
    const paint = (t) => (background ? `${background}${foreground}${paintBg(t)}\x1b[0m` : `${t}\x1b[0m`)
    const pad = (t, n) => {
      const cut = fit(t, n)
      return cut + ' '.repeat(Math.max(0, n - width(cut.replace(/\x1b\[[0-9;]*m/g, ''))))
    }
    const title = name ? ` ${width(name) > W - 6 ? `${fit(name, W - 7)}…` : name} ` : '' // too long: cut (a question shows all of it inside)
    const row = (i, t) => `\x1b[${y + i};${x}H${paint(t)}`
    let out = row(0, c.brand('╭─') + c.bright(c.bold(title)) + c.brand('─'.repeat(Math.max(0, W - width(title) - 1)) + '╮'))
    const blank = c.brand('│') + ' '.repeat(W) + c.brand('│')
    for (let i = 0; i < PY; i++) out += row(1 + i, blank)
    for (let i = 0; i < h; i++) out += row(1 + PY + i, c.brand('│') + ' '.repeat(PX) + pad(lines[i] ?? '', w) + ' '.repeat(PX) + c.brand('│'))
    // what's in it can be selected (copied), all but its last line (the keys)
    const last = lines.findLastIndex((l) => String(l ?? '').trim())
    for (let i = 0; i < Math.min(h, last); i++) this.regions.set(y + 1 + PY + i, { x: x + 1 + PX, text: fit(lines[i] ?? '', w).replace(/\x1b\[[0-9;]*m/g, '').trimEnd() })
    for (let i = 0; i < PY; i++) out += row(1 + PY + h + i, blank)
    out += row(2 + 2 * PY + h - 1, c.brand('╰' + '─'.repeat(W) + '╯'))
    const cur = d.cursor?.(w)
    return [out, cur ? `\x1b[${y + 1 + PY + cur.row};${x + 1 + PX + Math.min(cur.col, w - 1)}H\x1b[?25h` : '\x1b[?25l']
  }

  // A pick shown as cards: one to choose from a few, in no groups (no filter to type into)
  #cards(pick) {
    return Boolean(pick && !pick.multi && pick.items.length <= 6 && !pick.items.some((x) => x.group))
  }

  // /select_model's screen as a dialog (gridLines draws it): wide, always as tall (typing never resizes it), the
  // cursor in the search
  #gridDialog() {
    const rl = this.rl
    const m = this.menu
    const g = m.pick.grid
    let field = 0
    return {
      title: plainOf(rl._prompt).replace(/\s*›?\s*$/, '').trim(),
      wide: true,
      fill: true,
      lines: (w, h) => {
        const r = gridLines(g, m.items, m.sel, rl.line, w, h)
        field = r.field
        m.pick.page = r.page
        return r.lines
      },
      cursor: () => ({ row: field, col: 2 + width(rl.line.slice(0, rl.cursor)) }),
    }
  }

  // The question being asked, as a dialog: its title; what's typed (the filter, or the answer) with the
  // cursor; a picker's choices. A short list (a few, one to choose) is shown as cards: the name, its
  // description under it. A permission (confirm) shows what just happened (the change or command it
  // asks about) above the choices. A picker's body (pick's option): a few lines saying what's going on.
  // Too little room: the keys and the countdown stay; the text, the choices, what it's about give way.
  #question(cols, rows) {
    const rl = this.rl
    const m = this.menu
    const plain = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*m/g, '')
    const title = plain(rl._prompt).replace(/\s*›?\s*$/, '').replace(/:\s*$/, '').trim()
    const lines = (k) => `${k} more line${k === 1 ? '' : 's'}`
    // what's typed, as the input box shows it: wrapped, at most FIELD_ROWS rows, the ones around the
    // cursor (more: the first go); rows, and the cursor's row in them and column
    const field = (w) => {
      const { rows: all, cur } = layoutInput(c.brand('› '), rl.line, rl.cursor, w - 1)
      const first = Math.max(0, Math.min(cur.row - FIELD_ROWS + 1, all.length - FIELD_ROWS))
      const below = all.length - first - FIELD_ROWS
      const up = first ? [c.faint(`↑ ${lines(first)}`)] : [] // what's hidden, said, as the input box says it
      return { rows: [...up, ...all.slice(first, first + FIELD_ROWS), ...(below > 0 ? [c.faint(`↓ ${lines(below)}`)] : [])], row: cur.row - first + up.length, col: cur.col }
    }
    const padTo = (t, n) => t + ' '.repeat(Math.max(0, n - width(plain(t))))
    const pick = m.pick
    const choices = pick ? m.items.filter((x) => !x.header) : []
    const cards = this.#cards(pick)
    const own = pick?.items.some((x) => x.own) // typing goes into "Something else", not a filter
    const typingOwn = m.items[m.sel]?.item?.own && m.items[m.sel].item.text // ←/→ move in what's typed; Tab goes on
    const body = pick?.body ? String(pick.body).split('\n') : []
    const hint = (pick?.nav ? (typingOwn ? 'Tab questions · ' : '←→ questions · ') : '') + (pick ? (pick.ctrlC ? 'Enter, Esc or Ctrl+C turn it off' : pick.fixed ? '↑↓ move · Enter choose · Esc close' : pick.multi ? `↑↓ move${pick.folded && !this.rl?.line ? ' · ←→ fold' : ''} · Space tick · Alt+A/N all/none · Enter take · Esc cancel · ${own ? 'type an answer' : 'type to filter'}` : `↑↓ move${pick.folded && !this.rl?.line ? ' · ←→ fold' : ''} · Enter choose · Esc cancel${own ? ' · type an answer' : cards ? '' : ' · type to filter'}`) : 'Enter send · Esc cancel')
    const timer = this.autoLine() // on its own line, so it's seen (and not cut off with the keys)
    const long = width(title) > this.#dialogBox(cols, rows).w - 6 // too long for the border: inside instead, said once
    // at most n rows; the rest said to be there
    const clip = (lines, n) => (lines.length <= n ? lines : [...lines.slice(0, Math.max(0, n - 1)), c.faint(`↓ ${lines.length - n + 1} more lines`)])
    // text on at most n rows of w, the last ending in "…" when there's more
    const rowsOf = (t, w, n) => {
      const r = wrapWords(t, w)
      return r.length <= n ? r : [...r.slice(0, n - 1), `${fit(r[n - 1], w - 1)}…`]
    }
    // what's being typed in a choice ("Something else"): its last n rows, as the input box shows it
    // (more than fit: the first go, "…" says so), so the newest text and the cursor stay in sight
    const typedRows = (t, w, n) => {
      const r = wrapWords(t, w - 2)
      return r.length <= n ? r : [`↑ ${lines(r.length - n)}`, ...r.slice(-n)] // what's hidden, said, as the input box says it
    }
    // a picker's text longer than its room (the whole changelog on /update): a window of it, which
    // PgUp/PgDn and the wheel move (↑↓ still choose), and where it is under it
    const scrolled = (lines, n) => {
      if (!pick) return clip(lines, n)
      const room = Math.max(1, n - 1)
      pick.textMax = Math.max(0, lines.length - room)
      if (!pick.textMax) return lines
      pick.textTop = Math.max(0, Math.min(pick.textTop ?? 0, pick.textMax))
      pick.textPage = Math.max(1, room - 1)
      const t = pick.textTop
      return [...lines.slice(t, t + room), c.faint(`${t + 1}–${Math.min(lines.length, t + room)} of ${lines.length} lines · PgUp/PgDn or the wheel scroll`)]
    }
    let at = 0
    return {
      title: long || title.length > 200 ? '' : title,
      cursor: (w) => (pick?.fixed || (cards && pick) || own ? null : ((f) => ({ row: at + f.row, col: f.col }))(field(w))),
      lines: (w, h) => {
        const rule = c.ghost('─'.repeat(w))
        const head = long ? [...wrapWords(c.bright(c.bold(title.slice(0, 1000))), w), ''] : []
        const text = body.flatMap((l) => wrapHang(/^https?:\/\/\S+$/.test(l.trim()) ? c.info(l) : c.muted(l), w)) // an address in its link color
        const intro = [...(pick?.tabs ? [...wrapAnsi(c.text(pick.tabs), w), ''] : []), ...head, ...text, ...(text.length ? [''] : [])]
        const keys = wrapParts(hint, w).map((r) => c.faint(r))
        if (!pick) {
          const shown = clip(intro, h - 2 - keys.length)
          const recent = this.askAbout ? this.#recent(w, Math.min(8, h - shown.length - 4 - keys.length), title) : []
          const top = [...recent, ...(recent.length ? [rule, ''] : []), ...shown]
          at = top.length
          return [...top, ...field(w).rows, '', ...keys]
        }
        const filter = pick.fixed || cards || own ? [] : [...field(w).rows, rule]
        const tail = ['', ...(timer ? wrapParts(timer, w).map((r) => c.warn(r)) : []), ...keys]
        // the cards: each its rows (a long name on two, a description on up to three), a gap between
        const blocks = !cards
          ? []
          : choices.map((x, i) => {
              const on = m.items[m.sel] === x
              const name = rowsOf(x.item.label, w - 2, 2).map((r, k) => (k ? '  ' : on ? `${c.brand('❯')} ` : '  ') + (on ? c.bright(c.bold(r)) : c.text(r)))
              const desc = x.item.desc ? (x.item.own && x.item.text ? typedRows : rowsOf)(String(x.item.desc), w - 2, 3).map((r) => `  ${on ? c.muted(r) : c.faint(r)}`) : []
              const rows = [...name, ...desc].map((r) => (on ? c.select(padTo(r, w)) : r))
              return i < choices.length - 1 && choices.some((y) => y.item.desc) ? [...rows, ''] : rows
            })
        const want = cards ? blocks.flat().length : Math.max(1, m.items.length)
        const least = Math.min(want, cards ? Math.max(...blocks.map((b) => b.length)) + 2 : 3) // the choices give way first, down to this
        const top0 = scrolled(intro, Math.max(3, h - tail.length - filter.length - least))
        const room = Math.max(1, h - tail.length - filter.length - top0.length)
        let list
        if (!m.items.length) list = [c.faint(`nothing matches "${rl.line}"`)] // a group shut while filtering still shows its name
        else if (!cards) list = this.#menuLines(w, Math.max(1, Math.min(room - (m.items.length > room ? 1 : 0), m.items.length))).slice(1)
        else if (blocks.flat().length <= room) list = blocks.flat()
        else {
          // not all of them fit: the chosen one and those around it, with how many more above and below
          let [a, b] = [Math.max(0, choices.findIndex((x) => m.items[m.sel] === x)), 0]
          b = a + 1
          const size = (a, b) => blocks.slice(a, b).flat().length + (a > 0) + (b < blocks.length)
          for (;;) {
            if (b < blocks.length && size(a, b + 1) <= room) b++
            else if (a > 0 && size(a - 1, b) <= room) a--
            else break
          }
          const up = a ? [c.faint(`↑ ${a} more`)] : []
          const down = b < blocks.length ? [c.faint(`↓ ${blocks.length - b} more`)] : []
          list = [...up, ...blocks.slice(a, b).flat().slice(0, Math.max(1, room - up.length - down.length)), ...down]
        }
        const recent = this.askAbout ? this.#recent(w, Math.min(8, h - tail.length - filter.length - top0.length - list.length - 2), title) : []
        const top = [...recent, ...(recent.length ? [rule, ''] : []), ...top0]
        at = top.length
        return [...top, ...filter, ...list, ...tail]
      },
    }
  }

  // The whole plan in a box (show_plan, /todos): every step and its state; the key closes it again.
  showPlan() {
    const todos = this.todos?.() ?? []
    if (!todos.length) return this.notice('No plan right now: the model writes one for a task of a few steps', 2500)
    const mark = { pending: '☐', in_progress: '◐', completed: '☑', stuck: '⚠' }
    const paint = { pending: c.muted, in_progress: (x) => c.info(c.bold(x)), completed: c.faint, stuck: c.warn }
    const done = todos.filter((t) => t.status === 'completed').length
    this.showText(`Plan · ${done} of ${todos.length} done`, todos.map((t) => paint[t.status](`${mark[t.status]} ${t.content}`) + (t.status === 'stuck' && t.why ? c.warn(`: ${t.why}`) : '') + (t.by ? c.faint(` · ${t.by}`) : '')).join('\n'), 'show_plan')
  }

  // The last lines of this task's output, at most n rows of w (what a question in the middle of the work
  // is about): whole lines, from the start of a block (not mid-sentence), without what the question
  // itself says (about: its text, e.g. the command it asks to run).
  #recent(w, n, about = '') {
    if (n <= 0) return []
    const flat = (t) => t.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
    const said = flat(about)
    const from = Math.max(0, (this.inputMark ?? 0) + 1) // this task's: from after your message
    const got = [] // [{ i, rows }]
    let used = 0
    let cut = false
    for (let i = this.log.length - 1; i >= from; i--) {
      const t = flat(this.log[i].replace(/^[\u2063\u2064]/, '')).replace(/^[^\w\s]{1,2} /, '')
      if (t.length >= 8 && said.includes(t)) continue // already in the question
      const rows = wrapHang(this.log[i].replace(/^[\u2063\u2064]/, ''), w)
      if (used + rows.length > n) {
        cut = true
        break
      }
      got.unshift({ i, rows })
      used += rows.length
    }
    // cut short: from the first line that starts a block (after a blank line, or not indented)
    const start = cut ? got.findIndex((g) => !flat(this.log[g.i - 1] ?? '') || /^\S/.test(plainOf(this.log[g.i]))) : 0
    const out = got.slice(Math.max(0, start)).flatMap((g) => g.rows)
    while (out.length && !plainOf(out[0]).trim()) out.shift()
    while (out.length && !plainOf(out.at(-1)).trim()) out.pop()
    return out
  }

  // One model reply: its thinking (dim, its own block), all of it as it comes, then the answer.
  // who: the model thinking, named over its thinking (helpers say their own: helperUI in agent.js)
  response(who) {
    const write = (x) => this.write(x)
    let think = null
    let skipped = false
    let text = null
    let was = null // the conversation before this reply's first line (discard)
    const mark = () => (was ??= this.full ? { n: this.log.length, open: this.log.at(-1), after: this.afterBlock } : null)
    return {
      think: (t) => {
        if (!t || text) return
        this.tokenAt = Date.now() // it answers: no longer "waiting for" it
        if (!think && !String(t).trim()) return // blank thinking (some servers send it): no "✻ thinking" over nothing
        if (!this.full && this.hideThinking) {
          // inline, what's printed stays: hidden, thinking isn't printed any more (one line says so, once)
          if (!think && !skipped) {
            skipped = true
            this.replying = true
            this.label = 'thinking'
            this.gap()
            this.print(c.faint(c.italic(`✻ ${who ? `${who} thinking` : 'thinking'} (hidden · ${this.keyFor('toggle_thinking') || 'alt+h'} shows it)`)))
          }
          if (!think) return
        }
        if (!think) {
          mark()
          this.replying = true // its own text shows it's at work: no spinner line after it
          this.liveStep = null
          this.label = 'thinking'
          this.gap()
          this.thinkBlock(() => this.print(c.faint(c.italic(`✻ ${who ? `${who} thinking` : 'thinking'}`))))
          const style = (x) => c.think(c.italic(x))
          think = new Block(write, { style })
          if (color) think = new Markdown(think, style)
        }
        this.thinkBlock(() => think.push(t), false)
      },
      text: (t) => {
        if (!t) return
        this.tokenAt = Date.now()
        if (!text) {
          mark()
          this.replying = true
          this.liveStep = null
          if (this.label === 'thinking') this.label = 'answering'
          if (think) this.thinkBlock(() => think.end(), false)
          this.gap()
          text = new Block(write, { marker: '● ', markerStyle: (x) => c.bright(c.bold(x)), style: c.text })
          if (color) text = new Markdown(text, c.text) // plain text (piped, NO_COLOR) stays as the model wrote it
        }
        text.push(t)
      },
      end: () => {
        if (text) text.end()
        else if (think) this.thinkBlock(() => think.end(), false)
        this.replying = false
        this.afterBlock = Boolean(text || think)
      },
      // taken back off the screen (a reply that turned out to be the provider's error: the next model
      // answers instead); full screen only, where the conversation is HeartCode's to redraw
      discard: () => {
        if (!was) return
        this.log.length = was.n
        this.log[was.n - 1] = was.open
        this.dirty(was.n - 1)
        this.afterBlock = was.after
        this.replying = false
        think = text = was = null
        this.render()
        return true
      },
    }
  }

  // a bug in a key's, a click's or a paste's handling: said once, and input keeps coming
  #guard(what, fn) {
    try {
      return fn()
    } catch (e) {
      const say = ownError(e, what)
      if (say) try {
        this.warn(say)
      } catch {}
    }
  }

  #rl() {
    if (this.rl) return this.rl
    const terminal = Boolean(this.input.isTTY && this.out.isTTY)
    const input = terminal ? keyStream(this.input, (...a) => this.#guard('the mouse', () => this.#mouse(...a)), (text) => this.#guard('a paste', () => !this.menu.pick && (this.#pasted(text), this.notice("Ctrl+V pastes at once · with Cmd+V, Terminal sends the text slowly and holds your keys until it's in", 15000), true))) : this.input
    // escapeCodeTimeout: how long a lone Esc waits to be the start of a key's sequence. Readline's
    // 500ms made Esc Esc and a letter typed right after one Alt+letter: the letter was lost and the
    // input not cleared. Sequences come in one piece (and keyStream holds a split one for 50ms).
    // In full screen render() draws everything: readline writes nothing. Its own redraws (a refresh,
    // Enter, a resize) wrote "clear to the end of the screen" straight to the terminal, wiping the input
    // box and the status bar until the next frame that differed.
    const output = terminal ? Object.create(this.out, { write: { value: (...a) => (this.full ? true : this.out.write(...a)) } }) : this.out
    this.rl = readline.createInterface({ input, output, terminal, historySize: 0, escapeCodeTimeout: 50 }) // HeartCode keeps its own history (below)
    // Our own line queue, so piped input isn't lost between questions.
    this.rl.on('line', (l) => {
      if (this.sent !== undefined) [l, this.sent] = [this.sent, undefined] // readline mangles multi-line text
      const w = this.waiters.shift()
      w ? w(l) : this.queue.push(l)
    })
    this.rl.on('close', () => {
      this.closed = true
      this.cancelAsk()
    })
    this.rl.on('SIGINT', () => (this.onInterrupt ? this.onInterrupt() : process.exit(130)))
    if (terminal) this.#keys(this.rl)
    return this.rl
  }

  // Full-screen mode: the alternate screen, the conversation on top, the input pinned to the
  // bottom row, the spinner and the suggestion menu just above the input. PgUp/PgDn scroll.
  // mouse: HeartCode takes the mouse (the wheel scrolls the conversation, dragging copies); off,
  // the terminal keeps it, so text is selected and copied the terminal's own way (over SSH too).
  fullscreen({ mouse = false } = {}) {
    if (this.full || !(this.input.isTTY && this.out.isTTY) || process.env.TERM === 'dumb') return
    this.full = true
    this.mouseOn = mouse ? MOUSE_ON : ''
    // alternate screen · kitty keyboard protocol (Shift/Cmd+Enter are told apart) · bracketed paste
    // · mouse reports (SGR), when HeartCode takes the mouse
    this.out.write('\x1b[?1049h\x1b[H\x1b[2J\x1b[>1u\x1b[?2004h' + this.mouseOn)
    this.frame0 = this.lastFrame = null
    // a new size: the whole screen again, after readline's own handler (it clears from its cursor down,
    // which took the input box and the status bar with it)
    this.out.on('resize', () => setImmediate(() => ((this.frameSize = this.lastFrame = null), this.render())))
    this.#rl()
    this.onExit = () => this.leaveFullscreen()
    process.on('exit', this.onExit) // taken off when this UI closes (a tab each: they'd pile up)
  }

  // Hands the terminal to another program (an editor) and takes it back afterwards.
  async outside(fn) {
    const wasFull = this.full
    if (wasFull) this.out.write(MOUSE_OFF + '\x1b[?2004l\x1b[<u\x1b[?1049l')
    this.rl?.pause()
    this.input.setRawMode?.(false)
    try {
      return await fn()
    } finally {
      this.input.setRawMode?.(true)
      this.rl?.resume()
      if (wasFull) {
        this.out.write('\x1b[?1049h\x1b[>1u\x1b[?2004h' + this.mouseOn)
        this.frame0 = this.lastFrame = null
        this.render()
      }
    }
  }

  // The key bound to an action now (keybindings.json can move or remove it), as people read it; null: none
  keyFor(action) {
    const k = Object.entries(this.keys ?? {}).find(([, v]) => v === action)?.[0]
    return k ? prettyKey(k) : null
  }

  // Taking the mouse, or giving it back to the terminal, now (the settings page's switch)
  setMouse(on) {
    this.mouseOn = on ? MOUSE_ON : ''
    if (this.full) this.out.write(on ? MOUSE_ON : MOUSE_OFF)
  }

  // The mouse: the wheel scrolls the conversation; dragging selects in it, copied when let go
  // (the terminal can't select itself while HeartCode takes the mouse). A click or a key clears it.
  // The mouse: the wheel scrolls (a dialog's own text, else the conversation); dragging selects, copied
  // when let go: in the conversation (it stays selected as it scrolls), in a dialog, the header's
  // folder, the input box or the status bar; a double click copies the word under it (an address, a
  // path, a model's name). The terminal can't select itself while HeartCode takes the mouse
  // (Shift+drag, or Option+drag on macOS, still lets it). A click or a key clears a selection.
  #mouse(b, x, y, up) {
    if (!this.full) return
    const modal = Boolean(this.dialog || (this.asking && !this.histOn && this.rl))
    if (b & 64) {
      if ((b & 0xc3) !== 64 && (b & 0xc3) !== 65) return
      if (this.dialog) return this.dialog.key?.({ name: b & 1 ? 'down' : 'up', wheel: true }), this.render()
      if (this.asking && this.menu.pick?.grid) return this.#move(b & 1 ? 1 : -1, false) // /select_model's: through the models
      if (this.asking && this.menu.pick?.textMax) return this.#scrollText(b & 1 ? 3 : -3) // a question's long text
      return this.#wheel(b & 1 ? -1 : 1) // 64 up, 65 down
    }
    if ((b & 3) !== 0 && !up) return // the left button only (a release says 3 in some terminals)
    const press = !(b & 32) && !up
    if (press) {
      const twice = this.lastClick && Date.now() - this.lastClick.t < 450 && this.lastClick.x === x && this.lastClick.y === y
      this.lastClick = { t: Date.now(), x, y }
      if (twice) return this.#copyWord(x, y)
      this.sel = null
      this.ssel = null
      this.flash = null
      const d = this.dialogAt
      if (modal && d && (x < d.x || y < d.y || x > d.x + d.W + 1 || y > d.y + d.H + 1)) return this.dialog ? this.setDialog(null) : this.render() // outside a dialog: closed (a question stays)
      if (!modal && y <= (this.tabBar?.(this.out.columns || 80)?.length ?? 0) && this.onTabClick) return this.onTabClick(x - 1) // the tab bar's rows (none with one tab)
      // the queued messages: the line opens them; one of them open: picked (again: back into the box)
      const q = modal ? undefined : this.queueAt?.get(y)
      if (q === 'open') return (this.qSel = this.ahead.length - 1), this.render()
      if (q !== undefined) return q === this.qSel ? (this.#queueKey({ name: 'return' }), this.render()) : ((this.qSel = q), this.render())
      if (modal || this.regions?.has(y)) {
        // a dialog, the header, the input, the status bar: a screen selection (a click without a drag: the dialog's own)
        this.ssel = { a: { x, y }, b: { x, y }, moved: false, rows: this.regions, inDialog: modal }
        return this.render()
      }
    }
    if (this.ssel) {
      const sel = this.ssel
      if (x !== sel.b.x || y !== sel.b.y) Object.assign(sel, { b: { x, y }, moved: true })
      if (up) {
        this.ssel = null
        const text = sel.moved && this.#selectedRows(sel).map((r) => r.text.trimEnd()).join('\n').trim()
        if (text) this.#copied(text)
        else if (sel.inDialog && this.dialog && this.dialogAt) this.dialog.click?.(x - this.dialogAt.cx, y - this.dialogAt.cy)
        else if (sel.inDialog) return this.render()
        if (text) this.flash = sel // left lit a moment, so you see what was copied
        if (text) setTimeout(() => this.flash === sel && ((this.flash = null), this.render()), 700).unref?.()
      }
      return this.render()
    }
    if (modal) return
    const v = this.viewAt
    if (!v) return
    const r = Math.min(Math.max(y - 1 - v.first, 0), v.avail - 1) // a drag past the edge stops at it
    const at = { row: v.top + Math.min(r, Math.max(0, v.count - 1)), col: x - 1 }
    if (press) {
      // a press: starts a selection, inside the conversation only
      this.sel = y - 1 >= v.first && y - 1 < v.first + v.count ? { a: at, b: at, moved: false } : null
      return this.render()
    }
    if (!this.sel) return
    if (at.row !== this.sel.b.row || at.col !== this.sel.b.col) Object.assign(this.sel, { b: at, moved: true })
    if (up) {
      const text = this.sel.moved && this.#selected()
      if (!text) this.sel = null
      else this.#copied(text)
    }
    this.render()
  }
  #copied(text) {
    this.notice(`copied ${text.length} character${text.length === 1 ? '' : 's'}${copyText(text) === 'osc' ? ' (if the terminal allows it)' : ''}`)
  }
  // A double click: the word under it (no spaces; quotes and brackets around it left out), copied.
  #copyWord(x, y) {
    this.sel = null
    let row = this.regions?.get(y)
    const v = this.viewAt
    if (!row && v && !this.dialog && y - 1 >= v.first && y - 1 < v.first + v.count) row = { x: 1, text: (this.#rows(this.out.columns || 80)[v.top + y - 1 - v.first] ?? '').replace(/\x1b\[[0-9;]*m/g, '') }
    if (!row) return
    const cells = [] // [char, its column]
    let col = row.x
    for (const ch of row.text) cells.push([ch, col]), (col += width(ch))
    const at = cells.findIndex(([, cx], i) => x >= cx && x < (cells[i + 1]?.[1] ?? cx + 1))
    if (at === -1 || /\s/.test(cells[at][0])) return
    let s = at
    let e = at
    while (s > 0 && !/\s/.test(cells[s - 1][0])) s--
    while (e < cells.length - 1 && !/\s/.test(cells[e + 1][0])) e++
    while (s < e && /["'`(\[{<]/.test(cells[s][0])) s++
    while (e > s && /["'`)\]}>,;:.!?]/.test(cells[e][0]) && !/^https?:\/\/\S+\/$/.test(cells.slice(s, e + 1).map((c) => c[0]).join(''))) e--
    let word = cells.slice(s, e + 1).map((c) => c[0]).join('')
    if (row.path && /[\\/~…]/.test(word)) word = row.path // the folder in the header: all of it, not what fits
    this.#copied(word)
    const sel = { a: { x: cells[s][1], y }, b: { x: cells[e][1], y }, rows: new Map([[y, row]]) }
    this.flash = sel
    setTimeout(() => this.flash === sel && ((this.flash = null), this.render()), 700).unref?.()
    this.render()
  }
  #selRange() {
    const { a, b } = this.sel
    return a.row < b.row || (a.row === b.row && a.col <= b.col) ? [a, b] : [b, a]
  }
  #selected() {
    const [s, e] = this.#selRange()
    const all = this.#rows(this.out.columns || 80)
    const lines = []
    for (let r = s.row; r <= e.row; r++) lines.push(sliceCols((all[r] ?? '').replace(/\x1b\[[0-9;]*m/g, ''), r === s.row ? s.col : 0, r === e.row ? e.col + 1 : Infinity).trimEnd())
    return lines.join('\n').trim()
  }

  // Sends a line at the main prompt as if typed; what was typed there comes back at the next prompt.
  submit(line) {
    this.kept = this.rl.line
    this.rl.line = line
    this.sent = line
    this.menu.items = []
    this.ttyWrite('\r', { name: 'return' })
  }

  // The conversation scrolls (rows up, negative: down); the tabs, the input and the status bar stay.
  scrollBy(n) {
    if (!this.full || this.out.hidden) return
    if (n > 0 && !this.viewAt?.top) return // the top already shows: nothing up there
    this.scroll = Math.max(0, this.scroll + n) // Infinity: the top (render keeps it in range)
    this.render()
  }
  // Alt+, and Alt+.: the message you sent before (up) or after the top row shown, at the top of the
  // screen, lit a moment; past your last one: the bottom again
  jumpMessage(dir) {
    if (!this.full || this.out.hidden || !this.viewAt) return
    let { top } = this.viewAt
    const { avail } = this.viewAt
    const cols = this.out.columns || 80
    let r
    for (;;) {
      this.#rows(cols)
      const rows = this.sentRows
      if (!rows.length && !this.#holes().length) return this.notice('No message of yours here yet', 2000)
      // from the one gone to last, while it's on screen (near the end it can't be the top row); else
      // from the top row; at the bottom, up: your last message first (even when it's on screen)
      const j = this.jumpedTo
      const at = j != null && j >= top && j < top + avail ? j : null
      r = dir < 0 ? (!this.scroll && at == null ? rows.at(-1) : rows.findLast((x) => x < (at ?? top))) : rows.find((x) => x > (at ?? top))
      // a part of the log not read yet between here and what was found (or past the last one) may hold one of yours: read it, look again
      const from = dir < 0 && !this.scroll && at == null ? Infinity : (at ?? top)
      const L = this.lazy
      const holes = this.#holes().map((n) => ({ n, row: this.memo.start[n * L.size] }))
      const hole = dir < 0 ? holes.findLast((h) => h.row + L.size <= from) : holes.find((h) => h.row >= from)
      if (!hole || (r !== undefined && (dir < 0 ? r > hole.row : r < hole.row))) break
      const d = this.#fill(hole.n)
      if (hole.row < top) top += d
    }
    if (r === undefined) {
      if (dir > 0) return (this.jumpedTo = null), this.scrollBy(-Infinity), this.notice('', 0)
      return this.notice(`Your first message · ${this.keyFor('next_message')} the next`, 2500)
    }
    this.jumpedTo = r
    this.landTop = r // the scroll is set when it's drawn (the notice below takes a row)
    this.scroll ||= 1 // and so does "↓ … lines below": in that same frame, not one later (that moved it off the top)
    this.landed = r
    clearTimeout(this.landedTimer)
    this.landedTimer = setTimeout(() => ((this.landed = null), this.render()), 700).unref?.()
    const rows = this.sentRows
    this.notice(`Your message ${rows.indexOf(r) + 1} of ${rows.length} · ${this.keyFor('prev_message')} before · ${this.keyFor('next_message')} after`, 3000)
  }
  // The wheel: a line per event when they come in a stream (a trackpad, a wheel spun fast), three for a
  // lone notch; the screen drawn once a frame however many come (each its own drawing was jerky)
  #wheel(dir) {
    if (!this.full || this.out.hidden || (dir > 0 && !this.viewAt?.top)) return // the top already shows: nothing up there
    const now = Date.now()
    const step = now - (this.wheelAt ?? 0) < 60 ? 1 : 3
    this.wheelAt = now
    this.scroll = Math.max(0, this.scroll + dir * step)
    this.wheelDraw ??= setTimeout(() => ((this.wheelDraw = null), this.render()), 16)
  }
  page() {
    return Math.max(1, (this.out.rows || 24) - 4)
  }

  // Back to the normal screen, leaving the conversation in the terminal's scrollback.
  // The conversation's last lines are left in the terminal (a long session's thousands of lines kept it
  // scrolling for a while after quitting): the rest is in the session (/resume, heart --resume).
  leaveFullscreen() {
    if (!this.full) return
    this.full = false
    const keep = 300
    const tail = this.log.slice(-(keep + 50)).filter((l) => l !== this.lazy?.ph) // (a long log: not all of it joined, only the end)
    const lines = tail.join('\n').replace(/[\u2063\u2064]/g, '').replace(/\n+$/, '').split('\n')
    const more = this.log.length - tail.length
    const left = lines.length + more > keep ? `${c.faint(`… ${lines.length + more - keep} earlier lines in the session${this.sessionNumber?.() ? ` (heart --resume ${this.sessionNumber()})` : ''}`)}\n` : ''
    this.out.write(MOUSE_OFF + '\x1b[?2004l\x1b[<u\x1b[?1049l' + left + lines.slice(-keep).join('\n') + '\n')
  }

  // After a theme change: what's on screen already, in the new colors (before/after: themeCodes()).
  recolor(before, after) {
    const swap = new Map(Object.keys(before).filter((k) => before[k] && before[k] !== after[k]).map((k) => [before[k], after[k]]))
    if (swap.size) {
      this.fullLog()
      const re = new RegExp([...swap.keys()].map((x) => x.replace(/[[\]\\^$.|?*+()]/g, '\\$&')).join('|'), 'g')
      this.log = this.log.map((l) => l.replace(re, (m) => swap.get(m)))
      this.dirty(0)
      if (this.rl) this.rl.setPrompt(this.rl._prompt.replace(re, (m) => swap.get(m))) // the input's ♥, while it waits
      if (this.mainPrompt) this.mainPrompt = this.mainPrompt.replace(re, (m) => swap.get(m)) // and while it works
      this.wrapped = []
    }
    this.render()
  }

  // Replaces the conversation on screen (resuming or rewinding a session). lazy (sessions.js): the lines
  // of parts not read yet are lazy.ph; they're read (lazy.load(n)) when the screen gets near them, or
  // all of them with fullLog().
  setLog(lines, lazy) {
    this.lazy = lazy?.ph ? lazy : null
    if (!lines?.length) this.log = ['']
    else if (!this.lazy) this.log = markdownRows(lines)
    else {
      this.log = lines // (this very array: the session knows which parts it came from)
      for (let a = 0; a < lines.length; ) {
        let b = a
        while (b < lines.length && lines[b] !== this.lazy.ph) b++
        if (b > a) markdownRows(lines.slice(a, b)).forEach((l, k) => (lines[a + k] = l))
        while (b < lines.length && lines[b] === this.lazy.ph) b++
        a = b
      }
    }
    if (this.log.at(-1) !== '') this.log.push('')
    this.dirty(0)
    this.wrapped = []
    this.memo = null
    this.scroll = 0
    this.tail = '\n\n'
    this.render()
  }
  // the log changed before its open line (a step drawn again, a part read in, a command's output taken
  // back): the engine's copy is brought up to date from there (host.js syncLog)
  dirty(at) {
    this.logDirty = Math.min(this.logDirty ?? Infinity, at)
  }

  // The parts of the log not read yet (their first line is lazy.ph): their numbers.
  #holes() {
    const L = this.lazy
    const out = []
    if (L) for (let n = 0; n * L.size < this.log.length; n++) if (this.log[n * L.size] === L.ph) out.push(n)
    return out
  }
  // Reads part n into the log (its rows are drawn from the next #rows on).
  #load(n) {
    const L = this.lazy
    const lines = markdownRows(L.load(n))
    for (let k = 0; k < L.size; k++) this.log[n * L.size + k] = lines[k]
    this.dirty(n * L.size)
  }
  // Reads part n, and keeps what's on screen where it was: it grew above (or below) the rows shown, which isn't
  // a new line at the bottom. Returns how many rows it added.
  #fill(n) {
    const L = this.lazy
    const cols = this.out.columns || 80
    const before = this.#rows(cols).length
    const row0 = this.memo.start[n * L.size]
    this.#load(n)
    const d = this.#rows(cols).length - before
    if (this.rowsWere) this.rowsWere += d
    for (const e of this.sel ? [this.sel.a, this.sel.b] : []) if (e.row >= row0 + L.size) e.row += d
    for (const k of ['jumpedTo', 'landed']) if (this[k] >= row0 + L.size) this[k] += d
    return d
  }
  // All of the log, read (what a save of a changed log, a rewind or a fork needs); returns it.
  fullLog() {
    const holes = this.#holes()
    if (holes.length) {
      const cols = this.out.columns || 80
      const before = this.#rows(cols).length
      for (const n of holes) this.#load(n)
      if (this.rowsWere) this.rowsWere += this.#rows(cols).length - before
      this.sel = null
      this.jumpedTo = this.landed = null
    }
    this.lazy = null
    return this.log
  }
  // Before the frame: the parts the view will be on are read (never a blank screen where a part is).
  #ensure(cols) {
    if (!this.lazy) return
    for (let guard = 0; guard < 6; guard++) {
      const holes = this.#holes()
      if (!holes.length) return void (this.lazy = null)
      const total = this.#rows(cols).length
      const avail = this.viewAt?.avail ?? (this.out.rows || 24)
      const top = Math.max(0, total - avail - (this.scroll || 0)) // (Infinity: the top)
      const n = holes.find((n) => this.memo.start[n * this.lazy.size] < top + avail && this.memo.start[n * this.lazy.size] + this.lazy.size > top)
      if (n === undefined) return
      this.#fill(n)
    }
  }
  // After the frame is laid out: a part under the view that wasn't read (the estimate before it was a few rows off)
  // is read and the frame drawn again (true); the one just above or below the view is read beside the work.
  #prefetch(top, avail) {
    const L = this.lazy
    if (!L) return false
    const holes = this.#holes()
    const at = (n) => this.memo.start[n * L.size]
    const under = holes.find((n) => at(n) < top + avail && at(n) + L.size > top)
    if (under !== undefined) return this.#fill(under), true
    const near = holes.find((n) => at(n) < top + avail + L.size && at(n) + L.size > top - L.size)
    if (near !== undefined) this.prefetchTimer ??= setTimeout(() => {
      this.prefetchTimer = null
      const n = this.#holes().find((n) => this.memo?.start[n * L.size] !== undefined && n === near)
      if (n !== undefined && this.lazy === L) (this.#fill(n), this.render())
    }, 0).unref?.()
    return false
  }

  // Wipes the conversation off the screen (full screen) or the terminal.
  clear() {
    this.tail = ''
    if (!this.full) return this.out.isTTY && this.out.write('\x1b[2J\x1b[3J\x1b[H')
    this.log = ['']
    this.lazy = null
    this.sgr = {}
    this.wrapped = []
    this.scroll = 0
    this.dirty(0)
    this.render()
  }

  // Everything written inside fn is the model's thinking: its first line (the header) and the rest are
  // marked (a character in front of the line, TH and TB), so Alt+H can collapse them (#rows).
  // head: fn starts the block (writes its header); else it goes on with one
  thinkBlock(fn, head = true) {
    const was = this.thinkMark
    this.thinkMark = head ? TH : TB
    try {
      return fn()
    } finally {
      this.thinkMark = was
    }
  }

  // Alt+H: all the thinking, shown or collapsed to a line each (past and future); remembered
  toggleThinking(hide = !this.hideThinking) {
    this.hideThinking = hide
    this.onThinking?.(!hide)
    this.render()
  }

  // The conversation as screen rows (wrapped to the width; cached per line).
  // While it works, the step running spins its ● until its result; what it waits on between steps is
  // said once, by the spinner under the conversation.
  // Kept from one frame to the next (this.memo): only from the first line that changed on is wrapped
  // again, so a key typed in a conversation of 100,000 lines costs no more than in a short one. A part
  // of the log not read yet (lazy: placeholder lines) is one blank row per line, until it's read (#fill).
  #rows(cols) {
    if (this.wrapCols !== cols) [this.wrapped, this.wrapCols, this.memo] = [[], cols, null]
    const hide = Boolean(this.full && this.hideThinking)
    const m = this.memo?.hide === hide ? this.memo : (this.memo = { hide, lines: [], start: [], scan: [], rows: [], sent: [], live: -1 })
    const spin = this.timer && !this.asking ? c.running(FRAMES[this.frame % FRAMES.length]) : null
    const log = this.log
    let last = log.length - 1
    while (last >= 0 && !log[last]) last--
    let live = spin && this.liveStep ? [last, last - 1].find((i) => i >= 0 && log[i] === this.liveStep) ?? -1 : -1 // only while nothing came after it (but a group's names)
    // from where the last frame's rows still hold: the first line that changed, back to where a step of
    // the loop began (a thinking block is one), and to the live line (its row spins) and the block before it that this line may have joined
    let from = 0
    const kept = Math.min(m.lines.length, log.length)
    while (from < kept && m.lines[from] === log[from]) from++
    if (live >= 0) from = Math.min(from, live)
    if (m.live >= 0) from = Math.min(from, m.live)
    while (from > 0 && (m.start[from] === undefined || (m.scan[this.#stepBefore(m, from)] ?? -1) >= from)) from--
    const out = m.rows
    out.length = from < m.lines.length && m.start[from] !== undefined ? m.start[from] : from === 0 ? 0 : out.length
    m.lines.length = m.start.length = m.scan.length = from
    while (m.sent.length && m.sent.at(-1) >= out.length) m.sent.pop()
    m.live = live
    this.sentRows = m.sent // the rows your messages start on (Alt+, and Alt+.)
    const ph = this.lazy?.ph
    for (let i = from; i < log.length; i++) {
      const line = log[i]
      const ch = line.charCodeAt(0)
      m.start[i] = out.length
      if (ph && line === ph) {
        // a part not read yet: a blank row per line (LOG_CHUNK of them), nothing wrapped
        const end = Math.min(log.length, (Math.floor(i / this.lazy.size) + 1) * this.lazy.size)
        for (; i < end; i++) (m.lines[i] = ph), out.push('')
        i--
        continue
      }
      m.lines[i] = line
      const marked = ch === 0x2063 || ch === 0x2064
      if (hide && ch === 0x2064) {
        // a thinking block: its marked lines and the blank ones between, one line in their place
        let j = i + 1
        let n = 0
        let end = i
        while (j < log.length && (log[j].charCodeAt(0) === 0x2063 || !plainOf(log[j]).trim())) {
          if (log[j].charCodeAt(0) === 0x2063) (n++, (end = j))
          j++
        }
        const head = plainOf(line).slice(1).replace(/^\s*/, '')
        const said = n ? `${n} line${n > 1 ? 's' : ''} hidden` : 'hidden'
        if (i <= live && live <= end) live = -1
        out.push(...wrapHang(c.faint(c.italic(`${head.replace(/ thinking.*$/, ' thinking')} (${said} · ${this.keyFor('toggle_thinking') || 'alt+h'})`)), cols))
        for (let k = i + 1; k <= end; k++) m.lines[k] = log[k]
        m.scan[i] = j // where it stopped looking: a line written there later may belong to it
        i = end
        continue
      }
      if (hide && ch === 0x2063) continue // (a block's body whose header is gone)
      if (i === live) {
        out.push(...wrapHang(line.replace('●', spin), cols), ...(this.liveOut ?? []).flatMap((l) => wrapHang(l, cols))) // not kept: it changes every frame (and its output so far under it)
        continue
      }
      const w = this.wrapped[i]
      if (!w || w.src !== line) this.wrapped[i] = { src: line, rows: wrapHang(marked ? line.slice(1) : line, cols), sent: /^♥ \S/.test(plainOf(line)) } // at spaces, wrapped rows under the text
      if (this.wrapped[i].sent) m.sent.push(out.length)
      for (const r of this.wrapped[i].rows) out.push(r)
    }
    return out
  }
  // the step of the loop before line i (a thinking block's first line when i is inside or just after one)
  #stepBefore(m, i) {
    while (--i >= 0 && m.start[i] === undefined);
    return i
  }

  // Layout, top to bottom: header · conversation · spinner/menu · rule · input · rule · status bar.
  // a bug in drawing: said once (ownError), the keys and the work go on. Saying it draws again: the second time it is quiet
  render() {
    try {
      this.draw()
    } catch (e) {
      const say = ownError(e, 'drawing the screen')
      if (say) this.warn(say)
    }
  }

  draw() {
    this.onLog?.() // the engine keeps a copy of the log (the session file): what changed since, first
    if (!this.full || this.out.hidden) return // a tab in the background draws when it's shown
    const { out, rl, menu } = this
    const rows = out.rows || 24
    const cols = out.columns || 80
    // A question (a picker, a permission, something to type) is a dialog over the screen; the input
    // box behind it stays as it was.
    const asked = this.asking && !this.histOn && rl
    // The input box: the rows around the cursor, at most INPUT_ROWS; the rules count the rest.
    const typing = !this.asking && rl && this.mainPrompt // working: what's typed meanwhile shows in the box
    // while it works on your message, the input's ♥ beats (lub-dub, then a rest), a beat a second
    const prompt = typing && this.busySince && this.timer && !BEAT[this.frame % BEAT.length] ? this.mainPrompt.replace('♥', '♡') : this.mainPrompt
    const show = this.pasteShow ?? '' // a paste still coming in: its label stands at the cursor meanwhile
    const input = asked ? layoutInput(this.mainPrompt ?? ' ', '', 0, cols) : this.asking || typing ? layoutInput(this.asking ? rl._prompt : prompt, rl.line.slice(0, rl.cursor) + show + rl.line.slice(rl.cursor), rl.cursor + show.length, cols) : { rows: [''], cur: { row: 0, col: 0 } }
    const first = Math.max(0, Math.min(input.cur.row - INPUT_ROWS + 1, input.rows.length - INPUT_ROWS))
    const box = input.rows.slice(first, first + INPUT_ROWS)
    const inputRows = box.length
    const hiddenBelow = input.rows.length - first - box.length
    const rule = c.ghost('─'.repeat(cols))
    const note = (n, arrow) => c.ghost('── ') + c.faint(`${arrow} ${n} more line${n > 1 ? 's' : ''}`) + c.ghost(` ${'─'.repeat(Math.max(0, cols - 18 - String(n).length))}`)
    const statusText = this.status?.(cols) // the status bar (may be several lines, or '' when turned off)
    const below = [hiddenBelow ? note(hiddenBelow, '↓') : rule, ...(statusText ? statusText.split('\n').map((l) => fit(' ' + l, cols)) : [])]
    const bottom = []
    if (this.timer && !this.asking) {
      // the spinner on its own line, one status: the model not answering yet (since this request went),
      // else what's being done; the time in all (and Esc) on the next, on more lines when it doesn't fit
      const request = this.requestSince?.()
      const label = this.#label()
      const waiting = request && !(this.tokenAt >= request) && this.beforeRetry === undefined && Date.now() - request > 2000
      const status = String(waiting ? `${/^(working|thinking|answering)$/.test(plainOf(label)) ? '' : `${label} · `}waiting for ${this.waitingFor?.() || 'the model'}` : label).replace(/\s*[\r\n\t]+\s*/g, ' ') // never a line break or tab to the terminal: it would write on a row the screen doesn't know about, left there
      const timer = this.busySince ? `${short(this.worked())} · Esc twice to stop` : ''
      // One row, always: what's happening in a few words, how far the plan is, helpers at work, the
      // time. What's being done shows in the conversation above (its steps); nothing more here.
      const todos = this.todos?.() ?? []
      const done = todos.filter((t) => t.status === 'completed').length
      const extra = [todos.length && done < todos.length ? `plan ${done}/${todos.length}` : '', this.helpers.size ? `${this.helpers.size} helper${this.helpers.size === 1 ? '' : 's'}` : ''].filter(Boolean)
      const what = plainOf(status).split(' › ')[0]
      const tail = [...extra, timer].filter(Boolean).join(' · ')
      const room = Math.max(10, cols - 3 - width(tail) - (tail ? 3 : 0))
      bottom.push(fit(`${c.running(FRAMES[this.frame % FRAMES.length])} ${c.muted(width(what) > room ? `${fit(what, room - 1)}…` : what)}${tail ? c.faint(` · ${tail}`) : ''}`, cols)) // apart from the conversation above it: one empty row (below)
    }
    // the orchestrator's jobs at work: a line each (its number, kind and size, model, what it's doing, how
    // long, how many steps, tokens, cost), the newest few when there are many
    if (this.jobs.size && !this.asking) {
      const all = [...this.jobs.values()]
      const shown = all.slice(-5)
      bottom.push(fit(`  ${c.warn(c.bold('Jobs at work'))}`, cols))
      if (all.length > shown.length) bottom.push(c.faint(`    … ${all.length - shown.length} more (${this.keyFor('show_jobs') || '/jobs'})`))
      for (const j of shown) {
        const tag = `${j.kind}·${['Quick', 'Everyday', 'Build', 'Expert'][Math.min(j.level, 3)]}`
        const nums = this.jobNumbers?.(j) ?? ''
        const room = Math.max(10, cols - 8 - width(tag) - width(j.model ?? '') - width(nums) - 8)
        const now = j.now ? (width(j.now) > room ? `${fit(j.now, room - 1)}…` : j.now) : 'starting'
        bottom.push(fit(`  ${c.job(`#${j.n}`)} ${tag}  ${c.info(modelName(j.provider, j.model))}  ${c.running(FRAMES[this.frame % FRAMES.length])} ${now}  ${c.faint(nums)}`, cols)) // its spinner turns with the main one
      }
      bottom.push(fit(`  ${c.faint(`${all.length} job${all.length === 1 ? '' : 's'} · ${this.keyFor('show_jobs') || '/jobs'} all of them`)}`, cols))
    }
    // scrolled up: how far, and the keys for getting around (what doesn't fit goes: the words, then the last key)
    const held = () => {
      const keys = [[this.keyFor('scroll_bottom'), 'to the bottom'], [[this.keyFor('prev_message'), this.keyFor('next_message')].filter(Boolean).join(' '), 'your messages']].filter(([k]) => k)
      const below = `  ↓ ${Number.isFinite(this.scroll) ? this.scroll : 'more'} lines below`
      const tries = [[below + ' · held here for reading', keys.length], [below, keys.length], ...keys.map((_, i) => [below, keys.length - 1 - i])] // the words go before a key does
      for (const [head, n] of tries) {
        const line = [c.dim(head), ...keys.slice(0, n).map(([k, d]) => `${c.muted(k)} ${c.faint(d)}`)].join(c.ghost(' · '))
        if (!n || width(plainOf(line)) <= cols - 1) return line
      }
    }
    const belowAt = this.scroll ? bottom.push(held()) - 1 : -1 // its number once the scroll is known (below)
    // Messages queued while it works: one line, the latest and how many more (↑ or a click opens them);
    // open (qSel: the one picked), a few around the picked one, and the keys for them
    const queueRows = [] // [row in bottom, what a click there does: 'open' or a message's place]
    if (this.qSel != null && this.qSel >= this.ahead.length) this.qSel = this.ahead.length ? this.ahead.length - 1 : null
    if (this.ahead.length) {
      const key = (k, d) => `${c.muted(k)} ${c.faint(d)}`
      const sep = c.ghost(' · ')
      // the keys that fit (never one cut in half)
      const keysFit = (all, room) => {
        for (let n = all.length; n > 0; n--) {
          const keys = all.slice(0, n).map(([k, d]) => key(k, d)).join(sep)
          if (n === 1 || width(plainOf(keys)) <= room) return keys
        }
        return ''
      }
      const line = (l, picked) => {
        const msg = l.replace(/\s+/g, ' ')
        const room = Math.max(8, cols - 6)
        const text = width(msg) > room ? `${fit(msg, room - 1)}…` : msg
        return fit(picked ? `${c.brand('❯')} ${c.accent('↳')} ${c.bright(text)}` : `  ${c.accent('↳')} ${c.muted(text)}`, cols)
      }
      const n = this.ahead.length
      const joinable = this.ahead.filter((x) => !this.isCommand?.(x)).length > 1 // Alt+J: two messages or more (commands stay apart)
      if (this.qSel == null) {
        const said = c.faint(n > 1 ? `+${n - 1} more queued` : 'queued')
        const all = [['↑', n > 1 ? 'see all, edit, remove' : 'edit or remove'], [this.keyFor('send_first'), 'send now'], joinable && [this.keyFor('join_queue'), 'join'], [this.keyFor('queue_mode'), this.queueMode === 'one' ? 'one by one' : 'all together']].filter((x) => x && x[0])
        const tail = `${sep}${said}${sep}${keysFit(all, Math.max(10, cols - 30 - width(plainOf(said))))}`
        const room = Math.max(8, cols - 4 - width(plainOf(tail)))
        const msg = this.ahead.at(-1).replace(/\s+/g, ' ')
        queueRows.push([bottom.length, 'open'])
        bottom.push(fit(`  ${c.accent('↳')} ${c.muted(width(msg) > room ? `${fit(msg, room - 1)}…` : msg)}${tail}`, cols))
      } else {
        const from = Math.max(0, Math.min(this.qSel - 2, n - 5)) // five at most, the picked one among them
        if (from > 0) bottom.push(c.faint(`    ↑ ${from} more`))
        for (let i = from; i < Math.min(n, from + 5); i++) queueRows.push([bottom.length, i]), bottom.push(line(this.ahead[i], i === this.qSel))
        if (n > from + 5) bottom.push(c.faint(`    ↓ ${n - from - 5} more`))
        const all = [['↑↓', 'pick'], ['Del', 'remove'], ['Enter', 'edit'], joinable && [this.keyFor('join_queue'), 'join all'], [this.keyFor('clear_queue'), 'remove all'], ['Esc', 'done']].filter((x) => x && x[0])
        bottom.push(fit(`  ${c.faint(`${n} queued`)}${sep}${keysFit(all, cols - 16)}`, cols))
      }
    }
    if (this.noticeText) bottom.push(fit(this.noticeMark ? `${c.warn(this.noticeMark)} ${c.muted(this.noticeText)}` : `  ${c.muted(this.noticeText)}`, cols))
    if (menu.on && !asked) bottom.push(...this.#menuLines(cols))
    bottom.push(first ? note(first, '↑') : rule)
    for (let i = 0; i < bottom.length; i++) bottom[i] = bottom[i].replace(/[\r\n\t]/g, ' ') // a row is one row: a break in a label (a helper's, a command's) would be written on a row the screen doesn't track
    const head = [...(this.tabBar?.(cols) ?? []), ...(this.header?.(cols) ?? [])].map((l) => fit(l, cols))
    const inputTop = rows - below.length - inputRows + 1 // first row of the input
    // between the conversation and what's under it: the conversation's own empty rows at its end, two at
    // most; one while it works (above the spinner)
    this.#ensure(cols)
    const all = this.#rows(cols)
    let blank = 0
    while (blank < all.length && !plainOf(all[all.length - 1 - blank]).trim()) blank++
    const total = all.length - blank // (the rows themselves stay: they're kept for the next frame)
    const gap = this.timer && !this.asking ? 1 : Math.min(blank, 2)
    bottom.unshift(...Array(gap).fill('')) // (the rows counted in bottom before this move down by gap)
    const avail = Math.max(0, inputTop - 1 - bottom.length - head.length)
    // scrolled up: what you're reading stays put while new lines come in below (back at the bottom: it follows again)
    if (this.scroll && this.rowsWere && this.rowsCols === cols && total > this.rowsWere) this.scroll += total - this.rowsWere
    ;[this.rowsWere, this.rowsCols] = [total, cols]
    if (this.landTop != null) (this.scroll = Math.max(0, total - avail - this.landTop)), (this.landTop = null) // Alt+, or Alt+.: that message on the top row
    this.scroll = Math.min(this.scroll, Math.max(0, total - avail))
    if (belowAt >= 0) bottom[belowAt + gap] = this.scroll ? held() : '' // all of it fits after all: no "lines below"
    const top = Math.max(0, total - avail - this.scroll)
    const view = all.slice(top, Math.min(total, top + avail))
    if (this.#prefetch(top, avail)) return this.render() // a part was read under the view: drawn again
    this.viewAt = { top, first: head.length, avail, count: view.length } // where the conversation is, for the mouse
    this.queueAt = new Map(queueRows.map(([k, what]) => [head.length + avail + gap + k + 1, what])) // the queue's rows on screen, for a click
    if (this.landed != null && view[this.landed - top] !== undefined) view[this.landed - top] = highlight(view[this.landed - top], 0, Infinity) // the message Alt+, or Alt+. went to
    if (this.sel) {
      const [s, e] = this.#selRange()
      for (let i = Math.max(0, s.row - top); i <= Math.min(view.length - 1, e.row - top); i++) view[i] = highlight(view[i], top + i === s.row ? s.col : 0, top + i === e.row ? e.col + 1 : Infinity)
    }
    // a theme with a background: every row painted with it (a style ending its own background goes back to it)
    let row = background ? (line) => `${background}${foreground}${paintBg(line)}\x1b[K\x1b[0m` : (line) => `${line}\x1b[0m\x1b[K`
    let s = '\x1b[?25l'
    // a dialog open: everything behind it dimmed
    if (this.dialog || asked) {
      const plainRow = row
      row = (line) => plainRow(`\x1b[2m${line.replace(/\x1b\[(0|22)?m/g, (m) => m + '\x1b[2m')}`)
    }
    // only the rows that changed since the last frame are written (scrolling rewrote the whole screen
    // every time); a dialog or a selection over it, or a resize: all of them
    // a dialog open in the last frame too: the same, as long as the box itself stays where it was (it's
    // drawn over the rows again each frame; all of them once it moved, grew or closed). Writing every
    // row each frame under it made it flicker, 12 times a second while the spinner turns.
    // (a selection drawn over the screen: all of them, every time, as its old cells must go)
    const overlay = this.ssel || this.flash ? 'selection' : this.dialog || asked ? 'dialog' : ''
    const was = overlay !== 'selection' && overlay === this.frameOverlay && this.frameSize === `${rows}x${cols}` && drewLast === this ? this.frame0 : null // another tab drew since: all of it
    const frame = []
    let every = s // all the rows, for when the box moved (decided once it's drawn)
    const put = (r, line, always = false) => {
      const text = row(line)
      frame[r] = text
      every += `\x1b[${r};1H${text}`
      if (always || was?.[r] !== text) s += `\x1b[${r};1H${text}`
    }
    for (let r = 0; r < inputTop - 1; r++) {
      const i = r - head.length
      put(r + 1, i < 0 ? head[r] : i < avail ? (view[i] ?? '') : bottom[i - avail])
    }
    // the input and what's under it, every time: readline clears from the cursor down on its own (Enter)
    const marked = (line) => [...(this.pastes?.keys() ?? []), ...(this.pasteShow ? [this.pasteShow] : [])].reduce((l, k) => l.split(k).join(c.select(k)), line) // a paste's label stands out
    box.forEach((line, i) => put(inputTop + i, marked(line), true))
    below.forEach((line, i) => put(inputTop + inputRows + i, line, true))
    ;[this.frame0, this.frameOverlay, this.frameSize] = [frame, overlay, `${rows}x${cols}`]
    drewLast = this
    // what can be selected besides the conversation (screen rows from 1): the header's first line (the
    // project's folder), the input box, the status bar; with a dialog open, only what's in it
    const plain = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*m/g, '')
    const tabRows = this.tabBar?.(cols)?.length ?? 0
    this.regions = new Map()
    if (this.header && head[tabRows] !== undefined) this.regions.set(tabRows + 1, { x: 1, text: plain(head[tabRows]), path: this.folder }) // path: the whole folder (shown cut when long)
    box.forEach((line, i) => this.regions.set(inputTop + i, { x: 1, text: plain(line) }))
    below.slice(1).forEach((line, i) => this.regions.set(inputTop + inputRows + 1 + i, { x: 1, text: plain(line) }))
    let cursor
    if (this.dialog || asked) {
      this.regions = new Map()
      const [box, cur] = this.#drawDialog(cols, rows, this.dialog ? { title: this.dialog.title, fill: this.dialog.fill, lines: (w, h) => this.dialog.draw(w, h) } : this.menu.pick?.grid ? this.#gridDialog() : this.#question(cols, rows))
      const rect = JSON.stringify(this.dialogAt)
      if (rect !== this.frameRect) s = every // it moved, grew or shrank: the rows it no longer covers again
      this.frameRect = rect
      s += box
      cursor = cur // a question: its cursor in the box; else hidden
    } else {
      this.dialogAt = this.frameRect = null
      cursor = this.asking || typing ? `\x1b[${inputTop + input.cur.row - first};${input.cur.col + 1}H\x1b[?25h` : `\x1b[${inputTop};1H`
    }
    const frameText = `\x1b[?2026h${s}${this.#screenSelection()}${cursor}\x1b[?2026l` // shown at once where the terminal can (synchronized output), never half-drawn
    if (frameText === this.lastFrame && drewAt === this) return // the same as on screen (a spinner tick under a dialog): nothing written
    ;[this.lastFrame, drewAt] = [frameText, this]
    out.write(frameText)
  }

  // A selection outside the conversation (in a dialog, the header, the input, the status bar), or a
  // word just double-clicked: drawn reversed over what's there.
  #screenSelection() {
    const sel = this.ssel ?? this.flash
    if (!sel) return ''
    let out = ''
    for (const { y, x, text } of this.#selectedRows(sel)) out += `\x1b[${y};${x}H\x1b[7m${text}\x1b[27m`
    return out
  }
  // The rows a screen selection covers: [{ y, x, text }] (x: where the selected part starts).
  #selectedRows(sel) {
    const [a, b] = sel.a.y < sel.b.y || (sel.a.y === sel.b.y && sel.a.x <= sel.b.x) ? [sel.a, sel.b] : [sel.b, sel.a]
    const out = []
    for (let y = a.y; y <= b.y; y++) {
      const r = sel.rows?.get(y) ?? this.regions?.get(y)
      if (!r) continue
      const end = r.x + width(r.text) // just past its last cell
      const from = Math.max(r.x, y === a.y ? a.x : r.x)
      const to = Math.min(end, y === b.y ? b.x + 1 : end)
      if (to > from) out.push({ y, x: from, text: sliceCols(r.text, from - r.x, to - r.x) })
    }
    return out
  }


  // Keys while the prompt is up: PgUp/PgDn scroll; with the menu open, ↑↓ choose, Tab completes,
  // Enter picks (and runs a command), Esc hides it.
  #keys(rl) {
    const out = rl._writeToOutput.bind(rl)
    rl._writeToOutput = (t) => (this.full ? undefined : out(t)) // in full screen, render() draws the input
    const write = rl._ttyWrite.bind(rl)
    this.ttyWrite = write
    rl._ttyWrite = (s, key = {}) => {
      if (!this.full) return write(s, key)
      if (this.menu.pick?.auto) this.#armAuto() // a key: you're there; the wait starts again (debounced)
      if (this.sel || this.ssel) (this.sel = this.ssel = null), this.render() // a key ends a selection
      const bound = !(key.ctrl && key.name === 'c') && this.keys[keyId(key, s)] // ~/.heart/keybindings.json
      // a dialog: its keys, all of them; Esc (or its own key) closes it; Ctrl+C still stops and quits
      if (this.dialog && !(key.ctrl && key.name === 'c')) {
        if (key.name === 'escape' || (bound && bound.replace(/^\//, '') === String(this.dialog.toggle ?? '').replace(/^\//, ''))) return this.setDialog(null)
        return this.dialog.key?.(key, s), this.render()
      }
      if (this.recording) return this.recording.key(key, bound) // voice: Space, Enter, Esc; the rest waits
      // Ctrl+V: the clipboard read straight (as opencode and Claude Code do), not sent by the terminal
      // piece by piece (macOS Terminal: 1 KB every 0.1 s on Cmd+V, keys held behind it)
      if (key.ctrl && key.name === 'v' && !key.meta && !this.pasting && !this.menu.pick) {
        const clip = clipboardText()
        return clip ? this.#pasted(clip) : undefined
      }
      if (key.name === 'backspace' && !key.meta && !this.pasting && !this.menu.pick && this.pastes?.size) {
        const before = rl.line.slice(0, rl.cursor)
        const label = [...this.pastes.keys()].find((l) => before.endsWith(l))
        if (label) {
          rl.line = before.slice(0, -label.length) + rl.line.slice(rl.cursor)
          rl.cursor -= label.length
          return this.asking ? this.render() : this.#suggestWhileWorking()
        }
      }
      // A paste arrives as one keypress per character: kept up and put in the text once, at its end (a
      // render and a menu lookup per character took minutes for a big paste)
      if (this.pasting && !this.menu.pick && !(key.ctrl && key.name === 'c')) {
        if (key.name === 'paste-end') {
          const text = (this.pasteBuf ?? []).join('')
          this.pasteBuf = this.pasteShow = null
          this.pasting = false
          return this.#pasted(text)
        }
        if (key.name !== 'paste-start') {
          const ch = key.name === 'return' || key.name === 'enter' ? '\n' : key.name === 'tab' ? '\t' : key.ctrl || key.meta ? '' : s ?? ''
          ;(this.pasteBuf ??= []).push(ch)
          // macOS Terminal passes a paste on 1 KB every 100 ms, to any program (its tty I/O thread does;
          // nothing a program writes or sets changes it; keys pressed meanwhile queue behind it). So a
          // big one takes seconds: meanwhile the box shows "[Pasting ~N lines…]", counting up (one redraw
          // per piece), and "[Pasted ~N lines]" takes its place when it's in.
          if (ch === '\n') this.pasteNl = (this.pasteNl ?? 0) + 1
          this.pasteTick ??= setTimeout(() => {
            this.pasteTick = null
            if (!this.pasting || !this.pasteBuf) return (this.pasteNl = 0)
            this.pasteShow = `[Pasting ~${this.pasteNl + 1} lines…]`
            this.render()
          }, 50)
          return
        }
      }
      if (this.menu.pick?.ctrlC && key.ctrl && key.name === 'c') return this.cancelAsk()
      if (this.menu.pick?.grid?.saved && !(key.ctrl && key.name === 'c')) return // saved, closing: keys wait
      // Alt+←/→ (and Option+←/→, which many terminals send as Alt+B/F): a word back or on, shown at once. Readline
      // moves for Alt+B/F only, and draws nothing; for Alt+← sent as an arrow it doesn't move at all
      if (key.meta && !key.ctrl && ['left', 'right', 'b', 'f'].includes(key.name) && this.rl.line && !this.menu.pick?.fixed) {
        const l = this.rl.line
        const w = (ch) => /[\p{L}\p{N}_]/u.test(ch ?? '')
        let i = this.rl.cursor
        if (key.name === 'left' || key.name === 'b') {
          while (i > 0 && !w(l[i - 1])) i--
          while (i > 0 && w(l[i - 1])) i--
        } else {
          while (i < l.length && !w(l[i])) i++
          while (i < l.length && w(l[i])) i++
        }
        this.rl.cursor = i
        if (this.histAt >= 0) (this.histFrom = this.histAt), (this.histAt = -1) // moving inside a recalled message: ↑/↓ go by its lines now
        return this.render()
      }
      // a fixed dialog (pick(…, { fixed })): only its keys, nothing typed and no shortcuts
      if (this.menu.pick?.fixed && !['up', 'down', 'return', 'escape'].includes(key.name) && !(key.ctrl && key.name === 'c')) return
      // /select_model's screen: Alt+A/N pick all/none of the models shown, in the tab shown; Alt+↑↓ a picked one
      // earlier or later in the order; Alt+S saves; Alt+M the mode (before Alt+A sends, Alt+N switches tabs, Alt+↑↓ scroll)
      // Tab / Shift+Tab: the other tab (before Shift+Tab's permission mode)
      if (this.menu.pick?.grid && ((key.meta && ['a', 'n', 'up', 'down', 's', 'm'].includes(key.name)) || (key.name === 'tab' && !key.meta && !key.ctrl))) {
        const m = this.menu
        const gp = m.pick.grid
        const it = m.items[m.sel]
        const other = (f) => {
          f()
          this.refreshMenu()
          if (it?.item?.radio) (m.sel = Math.max(0, m.items.findIndex((x) => x.item.current))), this.render() // on a choice: the one in force there
        }
        if (key.name === 'tab') return other(() => gp.move(key.shift ? -1 : 1))
        if (key.name === 'm') return other(() => gp.toggleMode())
        if (key.name === 's') {
          // saved: said on the screen itself for a moment (where you're looking), then it closes
          m.pick.chosen = gp.result()
          gp.saved = true
          this.render()
          return setTimeout(() => {
            if (this.menu.pick?.grid !== gp) return
            this.rl.line = ''
            this.rl.cursor = 0
            write('\r', { name: 'return' })
          }, 700)
        }
        const shown = this.rl.line ? new Set(m.items.filter((r) => r.item?.key).map((r) => r.item.key)) : null
        if (key.name === 'up' || key.name === 'down') gp.order(it?.item, key.name === 'up' ? -1 : 1)
        else gp.all(key.name === 'a', shown)
        return this.refreshMenu()
      }
      // In a multi-select: Alt+A ticks all, Alt+N unticks all (before Alt+A sends and Alt+N switches tabs)
      if (this.menu.pick?.multi && key.meta && (key.name === 'a' || key.name === 'n')) {
        // with a filter typed: the ones it shows ("uncensored", Alt+A: all of those)
        const shown = this.rl.line ? new Set(this.menu.items.filter((r) => r.item).map((r) => r.item)) : null
        for (const x of this.menu.pick.items) if (!x.only && (!shown || shown.has(x))) x.checked = key.name === 'a'
        return this.refreshMenu()
      }
      if (bound) return this.#action(bound, write)
      // Space in an empty box starts voice straight away — no /voice needed (only when it's set up,
      // and not in a menu or a mid-task yes/no question, where Space types a space as usual)
      if (key.name === 'space' && !this.rl.line && !this.menu.pick && !(this.asking && !this.histOn) && this.voiceReady()) return this.#action('voice', write)
      if (!this.asking && !(key.ctrl && key.name === 'c')) return this.#typeAhead(s, key, write)
      // Shift+Tab: the mode at the prompt only; never while a question is open (between questions: the one before)
      if (key.name === 'tab' && key.shift && !this.menu.pick?.nav) return this.histOn ? this.cyclePermission() : undefined
      // A new line instead of sending: Shift/Ctrl/Alt/Cmd+Enter (arrive as "\n" or ESC+Enter),
      // Ctrl+J, "\" right before Enter, and line breaks inside a paste.
      if (key.name === 'paste-start' || key.name === 'paste-end') {
        this.pasting = key.name === 'paste-start'
        return
      }
      if ((key.name === 'return' || key.name === 'enter') && !this.menu.pick) {
        const backslash = key.name === 'return' && !key.meta && rl.line[rl.cursor - 1] === '\\'
        if (this.pasting || key.name === 'enter' || key.meta || backslash) {
          const at = rl.cursor - (backslash ? 1 : 0)
          rl.line = rl.line.slice(0, at) + '\n' + rl.line.slice(rl.cursor)
          rl.cursor = at + 1
          this.menu.items = []
          return this.render()
        }
      }
      if ((key.name === 'pageup' || key.name === 'pagedown') && this.menu.pick?.grid) return this.#move((key.name === 'pageup' ? -1 : 1) * (this.menu.pick.page || 10), false)
      if ((key.name === 'pageup' || key.name === 'pagedown') && this.menu.pick?.textMax) return this.#scrollText(key.name === 'pageup' ? -this.menu.pick.textPage : this.menu.pick.textPage)
      if (key.name === 'pageup' || key.name === 'pagedown') return this.scrollBy(key.name === 'pageup' ? this.page() : -this.page())
      const m = this.menu
      const it = m.on && m.items[m.sel]
      if (this.noticeText && !(key.ctrl && key.name === 'c')) this.notice('') // any key dismisses a notice
      // Esc in a typed question (a name, a key, "your answer"): cancels it, as an empty answer would
      if (key.name === 'escape' && !this.histOn && !m.pick) {
        rl.line = ''
        rl.cursor = 0
        return this.waiters.shift()?.(null)
      }

      // Esc twice with text in the input: clear it.
      if (key.name === 'escape' && !m.pick && rl.line) {
        const twice = key.sequence === '\x1b\x1b' || Date.now() - (this.lastEscape ?? 0) < 800 // a lone Esc also comes with meta set
        this.lastEscape = twice ? 0 : Date.now()
        if (twice) {
          this.clearInput() // wiped, not lost: ↑ brings it back
          return this.refreshMenu()
        }
        // the first Esc still closes the suggestion menu (below)
      }
      // Esc twice on an empty input: whatever onDoubleEscape returns is sent (e.g. "/rewind").
      else if (key.name === 'escape' && !m.pick && !rl.line && this.onDoubleEscape) {
        const twice = key.sequence === '\x1b\x1b' || Date.now() - (this.lastEscape ?? 0) < 800 // a lone Esc also comes with meta set
        this.lastEscape = twice ? 0 : Date.now()
        if (twice) {
          rl.line = this.onDoubleEscape()
          this.sent = rl.line
          return write('\r', { name: 'return' })
        }
        return
      }
      if (m.pick?.grid) {
        // /select_model's screen: ←→ the tab (as Tab), Enter picks or chooses the row, typing (spaces too) searches,
        // Esc clears the search first. Switching: the cursor stays on the model it's on (on a choice: the one in force there)
        const gp = m.pick.grid
        const other = (f) => {
          f()
          this.refreshMenu()
          if (it?.item?.radio) (m.sel = Math.max(0, m.items.findIndex((x) => x.item.current))), this.render()
        }
        if ((key.name === 'left' || key.name === 'right') && !key.meta) return other(() => gp.move(key.name === 'left' ? -1 : 1))
        if (key.name === 'up' || key.name === 'down') return this.#move(key.name === 'up' ? -1 : 1, false) // stops at the ends: ↑ on the first choice never lands on model #148
        if (key.name === 'return' || key.name === 'enter') return it?.item && gp.space(it.item), this.refreshMenu()
        if (key.name === 'escape' && rl.line) return (rl.line = ''), (rl.cursor = 0), this.refreshMenu()
      }
      if (m.pick) {
        // groups that fold (pick's fold): Enter or Space on a header opens or shuts it, → opens, ← shuts
        // (← on an item: its group). With a filter typed (all that matches open at first): Enter or
        // Space on a header (←→ move in the filter), kept until the filter changes
        const typed = Boolean(rl.line)
        const set = typed ? (m.pick.filterShut ??= new Set()) : m.pick.folded
        const g = m.pick.folded && (it?.header ? it.group : !typed && key.name === 'left' && it?.item?.group)
        if (g && (it.header ? (typed ? ['return', 'space'] : ['return', 'space', 'left', 'right']) : ['left']).includes(key.name)) {
          const shut = key.name === 'left' || (key.name !== 'right' && !set.has(g))
          shut ? set.add(g) : set.delete(g)
          if (!it.header) m.items = [{ header: true, group: g }] // land on its header (refreshMenu keeps a group's header chosen)
          m.sel = it.header ? m.sel : 0
          return this.refreshMenu()
        }
        // an answer of their own (ask_user's "Something else"): what's typed goes into it, right there
        const own = m.pick.items.find((x) => x.own)
        const onOwn = own && it?.item === own
        const typing = own && !key.ctrl && !key.meta && ((key.name === 'backspace' && onOwn) || (/^[^\x00-\x1f\x7f]+$/.test(s ?? '') && !(key.name === 'space' && m.pick.multi && !onOwn)))
        if (typing) {
          own.hint ??= own.text ? 'type an answer' : own.desc // what it says before anything's typed
          own.text = key.name === 'backspace' ? (own.text ?? '').slice(0, -1) : (own.text ?? '') + s
          own.desc = own.text ? `› ${own.text}▏` : own.hint
          if (m.pick.multi) own.checked = Boolean(own.text)
          m.sel = m.items.findIndex((x) => x.item === own)
          return this.refreshMenu()
        }
        if (onOwn && own.text && (key.name === 'left' || key.name === 'right')) return // typing: not to another question (Tab still goes)
        if (onOwn && key.name === 'return' && !own.text?.trim() && !m.pick.multi) return // nothing typed yet: type it here
        // between questions (ask_user with several): what's ticked stays ticked
        if (m.pick.nav && !rl.line && (key.name === 'left' || key.name === 'right' || key.name === 'tab')) {
          m.pick.chosen = { nav: key.name === 'left' || (key.name === 'tab' && key.shift) ? -1 : 1 }
          return write('\r', { name: 'return' })
        }
        if (key.name === 'up' || key.name === 'down') return this.#move(key.name === 'up' ? -1 : 1)
        if (key.name === 'tab') return
        if (m.pick.multi && key.name === 'space' && it && !it.item?.only) {
          if (it.item) it.item.checked = !it.item.checked // Space ticks (on a group's name with a filter typed: nothing); Enter takes the ticked ones; Alt+A/N all/none (handled earlier, before tab shortcuts)
          return this.refreshMenu()
        }
        if (key.name === 'escape' || (key.name === 'return' && it?.item)) { // Enter on a group's name (a filter typed): nothing
          const ticked = m.pick.items.filter((x) => x.checked)
          m.pick.chosen = key.name !== 'return' ? null : m.pick.multi ? (ticked.length && !it.item.only ? ticked : [it.item]) : it.item // only: an entry that stands alone (Enter on it takes just it)
          if (m.pick.chosen && m.pick.multi) m.pick.chosen.cursor = it.item // the line Enter was pressed on (the caller may ask: just it, or the ticked ones)
          rl.line = ''
          rl.cursor = 0
          return write('\r', { name: 'return' })
        }
        if (key.name === 'return') return // nothing matches the filter
        if (!own && this.#cards(m.pick)) return // cards have no filter: typing into one nobody sees would hide them all
        write(s, key)
        return this.refreshMenu()
      }
      // ↑/↓: through earlier messages, one a press (a long one too); between the lines of what's typed, or of a recalled
      // message once ←/→ or a key moved inside it, then on through the messages (unless the suggestion menu is open and
      // the user hasn't started going through history).
      if ((key.name === 'up' || key.name === 'down') && this.histOn && !key.ctrl && !key.meta && (!it || this.histAt >= 0)) {
        if (this.histAt < 0 && this.#moveLine(key.name === 'up' ? -1 : 1)) return this.render() // going through earlier messages: one a press; moved inside one (←/→, typing): its lines first
        this.#browse(key.name === 'up' ? 1 : -1)
        return this.refreshMenu()
      }
      if (key.name !== 'up' && key.name !== 'down' && this.histAt >= 0) (this.histFrom = this.histAt), (this.histAt = -1) // typing ends the browsing (↑ past its first line goes on from there)
      if (it && (key.name === 'up' || key.name === 'down')) {
        m.sel = (m.sel + (key.name === 'up' ? m.items.length - 1 : 1)) % m.items.length
        return this.render()
      }
      if (it && key.name === 'escape') {
        m.off = rl.line
        return this.refreshMenu()
      }
      // Tab only completes the text: the menu closes (no list of a command's choices pops up); Enter runs it
      if (m.on && key.name === 'tab') {
        if (!it) return
        this.#accept(it)
        m.off = rl.line
        return this.refreshMenu()
      }
      if (it && key.name === 'return' && rl.line.slice(it.start, it.end) !== it.value) {
        this.#accept(it)
        if (it.insertOnly) return
      }
      if (key.name === 'return') {
        m.items = []
        this.sent = rl.line
      }
      write(s, key)
      if (m.on) this.refreshMenu()
      else this.render()
    }
    // a bug in a key's handling: logged and said, and the keys keep coming (a throw here ends readline's
    // reading of keys for good: the screen froze)
    const keyed = rl._ttyWrite
    rl._ttyWrite = (s, key) => this.#guard('a key', () => keyed(s, key))
  }

  // Typing while HeartCode works: the text stays in the box; Enter queues it (shown above the
  // Esc to stop a running task asks for a second Esc within 2.5s first, so a stray tap doesn't kill
  // the work. (Flushing the queue with send_first/send_all still stops at once — that's deliberate.)
  escStop() {
    if (!this.onEscape) return
    if (Date.now() - (this.escArm ?? 0) < 2500) return (this.escArm = 0), this.onEscape()
    this.escArm = Date.now()
    this.notice('Esc again to stop', 2500, '⏹')
  }

  // input), sent when the answer is done, or at once with send_first / send_all. Esc stops the task.
  // Queued messages taken back into the box (Esc, ↑): before what's typed there, one a line.
  #unqueue(msgs) {
    const rl = this.rl
    rl.line = [...msgs, rl.line].filter((x) => x.trim()).join('\n')
    rl.cursor = rl.line.length
    this.escArm = 0
    this.render()
  }
  // The queued messages open (qSel): ↑↓ pick, Delete/Backspace remove, Enter back into the box to
  // change, Esc closes them. True when the key was theirs; any other key closes them and types as usual.
  #queueKey(key) {
    const n = this.ahead.length
    if (key.name === 'escape') return (this.qSel = null), true
    if (key.name === 'up') return (this.qSel = Math.max(0, this.qSel - 1)), true
    if (key.name === 'down') return (this.qSel = this.qSel + 1 < n ? this.qSel + 1 : null), true // past the last: back in the box
    if (key.name === 'delete' || key.name === 'backspace') {
      this.ahead.splice(this.qSel, 1)
      this.qSel = this.ahead.length ? Math.min(this.qSel, this.ahead.length - 1) : null
      this.notice(this.ahead.length ? `Removed · ${this.ahead.length} still queued` : 'Removed · nothing queued now', 2000)
      return true
    }
    if (key.name === 'return' && !key.meta) {
      const [msg] = this.ahead.splice(this.qSel, 1)
      this.qSel = null
      this.#unqueue([msg])
      return true
    }
    this.qSel = null
    return false
  }
  #typeAhead(s, key, write) {
    const rl = this.rl
    const m = this.menu
    const it = m.on && m.items[m.sel] // a suggestion is highlighted (commands/@files show while working too)
    // Ctrl+D: readline would close on it (the keyboard dead, the screen left as it is); quitting is /exit
    if (key.ctrl && key.name === 'd') return rl.line ? write(s, key) : this.notice('Esc twice stops the task · /exit quits HeartCode', 2500)
    if (this.qSel != null && this.#queueKey(key)) return this.render() // the queued messages open: their keys first (Esc closes them, it doesn't stop)
    // Esc while it works: stop it (twice, so a stray tap doesn't); the suggestions open: closes them first.
    // What's typed and what's queued stay (↑ goes onto the queued ones)
    if (key.name === 'escape') {
      if (m.on) return (m.off = rl.line), this.#suggestWhileWorking()
      return this.escStop()
    }
    // ↑ in an empty box: onto the queued messages, the latest picked
    if (key.name === 'up' && !rl.line && this.ahead.length && !it) return (this.qSel = this.ahead.length - 1), this.render()
    if (key.name === 'tab' && key.shift) return this.cyclePermission()
    // Shift+Enter, Option+Enter: a new line in the box, as at the prompt (readline would send the line)
    if (key.name === 'enter' || (key.name === 'return' && key.meta)) {
      rl.line = rl.line.slice(0, rl.cursor) + '\n' + rl.line.slice(rl.cursor)
      rl.cursor++
      m.items = []
      return this.render()
    }
    if (key.name === 'pageup' || key.name === 'pagedown') return this.scrollBy(key.name === 'pageup' ? this.page() : -this.page())
    if (it && (key.name === 'up' || key.name === 'down')) {
      m.sel = (m.sel + (key.name === 'up' ? m.items.length - 1 : 1)) % m.items.length
      return this.render()
    }
    // ↑/↓: between the lines of what's typed, then through earlier messages, as at the prompt
    if ((key.name === 'up' || key.name === 'down') && !key.ctrl && !key.meta) {
      if (this.histAt >= 0 || !this.#moveLine(key.name === 'up' ? -1 : 1)) this.#browse(key.name === 'up' ? 1 : -1), (m.off = rl.line), (m.items = []) // a recalled "/command" doesn't open the menu
      return this.render()
    }
    if (key.name !== 'up' && key.name !== 'down' && this.histAt >= 0) (this.histFrom = this.histAt), (this.histAt = -1) // typing ends the browsing (↑ past its first line goes on from there)
    if (m.on && key.name === 'tab') {
      if (it) (this.#accept(it), (m.off = rl.line))
      return this.#suggestWhileWorking()
    }
    if (key.name === 'return' && !key.meta && !this.pasting) {
      if (it && rl.line.slice(it.start, it.end) !== it.value) {
        this.#accept(it) // complete first, then send on the next Enter
        if (it.insertOnly) return // a file goes into the text; the message isn't done
      }
      if (it && rl.line.slice(it.start, it.end) !== it.value + (it.space && !it.insertOnly ? ' ' : '')) return
      const line = rl.line.trim()
      // the message being answered, again (Enter pressed twice, or ↑ Enter while it seemed stuck): said,
      // not queued to be answered twice; Enter again queues it
      if (line && line === this.history().at(-1) && this.dupWarned !== line && !this.ahead.includes(line) && !this.isCommand?.(line)) {
        this.dupWarned = line
        return this.notice('That is the message being answered now · Enter again to send it once more', 4000)
      }
      if (this.dupWarned) (this.dupWarned = null), this.notice('') // sent once more, as asked: the warning's done
      rl.line = ''
      rl.cursor = 0
      m.items = []
      m.off = null
      if (line && !this.onNow?.(line)) this.ahead.push(line) // a command that leaves the conversation alone runs now, beside the task (onNow); the rest when it's done (the queue)
      return this.render()
    }
    if (['up', 'down', 'tab'].includes(key.name) || key.name === 'paste-start' || key.name === 'paste-end') {
      if (key.name.startsWith('paste')) this.pasting = key.name === 'paste-start'
      return
    }
    if (this.pasting && key.name === 'return') {
      rl.line = rl.line.slice(0, rl.cursor) + '\n' + rl.line.slice(rl.cursor)
      rl.cursor++
    } else write(s, key)
    this.#suggestWhileWorking()
  }

  // Pasted text into the box at the cursor (a paste's end, or the clipboard read straight): one redraw.
  #pasted(text) {
    const rl = this.rl
    this.pasteNl = 0
    text = this.#pasteLabel(droppedPaths(text) ?? text)
    if (text) {
      rl.line = rl.line.slice(0, rl.cursor) + text + rl.line.slice(rl.cursor)
      rl.cursor += text.length
      this.histAt = -1
    }
    if (!this.asking) return this.#suggestWhileWorking()
    this.menu.items = []
    return this.menu.on ? this.refreshMenu() : this.render()
  }

  // A paste of more than 5 lines (or 2000 characters) shows as "[Pasted 985 lines]" in the box and goes in
  // whole when sent: the model has it at once. One too big for a message (over 200,000 characters) is
  // saved to a file instead (~/.heart/outputs/pastes, which the model reads without asking) and the label
  // names it. Backspace right after a label takes it whole.
  #pasteLabel(text) {
    const n = text.split('\n').length
    if (n <= 5 && text.length <= 2000) return text
    const what = n > 1 ? `${n} lines` : `${text.length} characters`
    if (text.length <= 200_000) {
      let label = `[Pasted ${what}]`
      for (let k = 2; this.pastes?.has(label); k++) label = `[Pasted ${what} #${k}]`
      ;(this.pastes ??= new Map()).set(label, text)
      return label
    }
    let file
    try {
      const dir = path.join(HOME, 'outputs', 'pastes')
      fs.mkdirSync(dir, { recursive: true })
      const d = new Date()
      const stamp = `${d.getFullYear()}-${[d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join('-')}`
      file = path.join(dir, `paste-${stamp}.txt`)
      for (let k = 2; fs.existsSync(file); k++) file = path.join(dir, `paste-${stamp}-${k}.txt`)
      fs.writeFileSync(file, text)
    } catch (e) {
      log('ui', `could not save the paste: ${e.message}`)
      return text
    }
    const home = os.homedir()
    const shown = file.startsWith(home + path.sep) ? '~' + file.slice(home.length) : file // ~/… : the model's read_file takes it
    const label = `[Pasted ${what}: ${shown}]`
    ;(this.pastes ??= new Map()).set(label, null)
    return label
  }

  // A message with its paste labels swapped for the pasted text (the box and the conversation keep the labels)
  unpaste(line) {
    for (const [label, text] of this.pastes ?? []) if (text && line?.includes(label)) line = line.split(label).join(text)
    return line
  }

  // Commands and @files suggested while the model works (type-ahead), the same menu as at the prompt.
  #suggestWhileWorking() {
    const rl = this.rl
    const before = rl.line.slice(0, rl.cursor)
    this.menu.on = this.full && !this.pasting && this.menu.off !== rl.line && (/^\/\S*$/.test(rl.line.trimStart()) || /(^|\s)@\S*$/.test(before))
    if (this.menu.off !== rl.line) this.menu.off = this.menu.on ? this.menu.off : null
    if (this.menu.on) this.refreshMenu()
    else (this.menu.items = []), this.render()
  }

  // A key from keybindings.json: an action, or text to send (a /command, a message).
  #action(what, write) {
    const rl = this.rl
    const m = this.menu
    switch (what) {
      case 'none':
        return
      case 'new_tab':
      case 'close_tab':
      case 'next_tab':
      case 'prev_tab':
        return this.onTab?.(what)
      case 'voice':
        if (m.pick || (this.asking && !this.histOn)) return
        return this.dictateIn()
      case 'background_log':
        return this.onPanel?.()
      case 'show_plan':
        return this.showPlan()
      case 'toggle_thinking':
        this.toggleThinking()
        return this.notice(this.hideThinking ? `Thinking hidden · ${this.keyFor('toggle_thinking') || 'alt+h'} shows it` : 'Thinking shown', 2500)
      case 'show_jobs':
        return this.onJobs?.() ?? this.notice('No jobs: the orchestrator gives them out', 2500)
      case 'stop':
        return this.asking ? undefined : this.onEscape?.()
      case 'cycle_permissions':
        return this.asking && !this.histOn ? undefined : this.cyclePermission() // not while a question is open
      case 'newline':
        rl.line = rl.line.slice(0, rl.cursor) + '\n' + rl.line.slice(rl.cursor)
        rl.cursor++
        return this.render()
      case 'clear_input':
        this.clearInput()
        return this.refreshMenu()
      case 'send_first':
      case 'send_all':
        if (!this.ahead.length) return this.notice('Nothing queued: while it works, type a message and press Enter', 2500)
        this.sendNow = what === 'send_all' ? 'all' : 'first'
        if (this.asking && !this.histOn) this.cancelAsk() // a question in the middle of the work: answered no
        return this.onEscape?.() // stops the answer; the next prompt takes the queue (ask)
      case 'queue_mode':
        this.queueMode = this.queueMode === 'one' ? 'all' : 'one'
        this.onQueueMode?.(this.queueMode)
        return this.notice(`When an answer is done: ${this.queueMode === 'all' ? 'all queued messages go together' : 'the next queued message goes'}`, 2500)
      default:
        if (/^tab_\d$/.test(what)) return this.onTab?.(what)
        break
      case 'scroll_up':
      case 'scroll_down':
        return this.scrollBy(what === 'scroll_up' ? this.page() : -this.page())
      case 'scroll_line_up':
      case 'scroll_line_down':
        return this.scrollBy(what === 'scroll_line_up' ? 3 : -3)
      case 'scroll_top':
      case 'scroll_bottom':
        return this.scrollBy(what === 'scroll_top' ? Infinity : -Infinity)
      // the queued messages as one (commands stay apart, run after it, as when they're sent together)
      case 'join_queue': {
        const msgs = this.ahead.filter((x) => !this.isCommand?.(x))
        if (msgs.length < 2) return this.notice(msgs.length ? 'Only one message queued' : 'Nothing queued', 2000)
        this.ahead = [msgs.join('\n\n'), ...this.ahead.filter((x) => this.isCommand?.(x))]
        this.qSel = this.qSel == null ? null : 0
        return this.notice(`${msgs.length} queued messages joined into one`, 2500)
      }
      case 'clear_queue': {
        const n = this.ahead.length
        if (!n) return this.notice('Nothing queued', 2000)
        this.ahead.length = 0
        this.qSel = null
        return this.notice(`${n === 1 ? 'The queued message' : `All ${n} queued messages`} removed`, 2500)
      }
      case 'prev_message':
      case 'next_message':
        return this.jumpMessage(what === 'prev_message' ? -1 : 1)
    }
    if (!this.asking) {
      if (!this.onNow?.(what)) this.ahead.push(what) // a command that can run beside the task runs now, as typed would
      return this.render()
    }
    if (!this.histOn || m.pick) return // only at the main prompt, not in a question or picker
    rl.line = what
    this.sent = what
    m.items = []
    write('\r', { name: 'return' })
  }

  // Voice: listening at once; the words go where the cursor is, in the box (also while it works), and
  // on Enter they're sent: at the prompt as if Enter was pressed, while it works as a message typed
  // then (a command that can run beside the task runs; the rest waits in the queue).
  async dictateIn(send = true) {
    const text = await this.dictate()
    if (!text) return
    const rl = this.rl
    const pad = rl.line && !/\s$/.test(rl.line.slice(0, rl.cursor)) ? ' ' : ''
    rl.line = rl.line.slice(0, rl.cursor) + pad + text + rl.line.slice(rl.cursor)
    rl.cursor += pad.length + text.length
    if (!send) return this.render()
    if (this.asking && this.histOn) {
      this.sent = rl.line
      this.menu.items = []
      return this.ttyWrite('\r', { name: 'return' })
    }
    if (this.asking) return this.render() // a question's answer: in its box, to check and send
    const line = rl.line.trim()
    rl.line = ''
    rl.cursor = 0
    if (line && !this.onNow?.(line)) this.ahead.push(line)
    this.render()
  }

  // Voice mode (/voice, or a key bound to voice): Space to talk, Space again to pause (and again to go on), Enter
  // (or the voice key) to finish, Esc to cancel. While you speak, what's been heard so far shows in
  // the input box (where the cursor was), redone about every second with the quickest model; a
  // stretch you pause or finish is done again with the best one. Returns the words, or null (Esc,
  // or it failed: said in a notice); the box is as it was, for the caller to put them in.
  // Is voice set up and usable (a provider/whisper and its key)? Space-to-talk and the header hint
  // only show up when it is; otherwise Space types a space as normal.
  voiceReady() {
    const { voice = {}, providers = {} } = this.voiceConfig?.() ?? {}
    return !voiceProblem(voice, providers)
  }

  // voiceConfig() → { voice, providers }: set by the app.
  async dictate() {
    if (this.recording) return null
    const { voice = {}, providers = {} } = this.voiceConfig?.() ?? {}
    const problem = voiceProblem(voice, providers)
    if (problem) return this.notice(problem, 8000), null
    const rl = this.rl
    const base = { line: rl?.line ?? '', cursor: rl?.cursor ?? 0 }
    const keep = !this.asking // working: the spinner line stays the task's
    const every = engineOf(voice, providers) === 'openai' ? 3000 : 900 // OpenAI's API (paid) is asked less often than this computer
    let said = '' // the stretches finished (paused), as the best model heard them
    let live = '' // the stretch going on, as heard so far
    let mic = null
    let busy = Promise.resolve() // a stretch being transcribed (one at a time, in order)
    let failed = null
    let finishing = false
    const words = () => [said, live].filter(Boolean).join(' ')
    const showBox = () => {
      if (!rl) return
      const before = base.line.slice(0, base.cursor)
      const t = words()
      const pad = t && before && !/\s$/.test(before) ? ' ' : ''
      rl.line = before + pad + t + base.line.slice(base.cursor)
      rl.cursor = before.length + pad.length + t.length
    }
    const draw = () => {
      showBox()
      const keys = 'Enter to send · Esc to cancel'
      if (finishing) return this.notice('transcribing the last part… (Esc cancels)', 60 * 60_000, '')
      this.notice(mic ? `${c.red('●')} listening ${Math.floor(mic.seconds())}s · Space to pause · ${keys}` : `paused · Space to go on · ${keys}`, 60 * 60_000, '')
    }
    const cancel = new AbortController() // Esc while the last part is transcribed: that request stops too
    const heard = (pcm, fast) =>
      transcribePcm(pcm, voice, providers, { fast, signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(30_000)]) }).catch((e) => { // a provider that hangs: given up on, never the keyboard held
        log('voice', e.message)
        failed = e.message
        return null
      })
    // while a stretch goes on: what's been said of it so far, again and again
    const follow = async (m) => {
      while (mic === m) {
        await new Promise((r) => setTimeout(r, every))
        if (mic !== m || m.seconds() < 0.6) continue
        const t = await heard(m.pcm(), true)
        if (mic === m && t !== null) (live = t), draw()
      }
    }
    const start = () => {
      failed = null
      mic = listen()
      follow(mic)
      draw()
    }
    // a pause: that stretch, done again with the best model, kept
    const pause = () => {
      const m = mic
      mic = null
      draw()
      busy = busy.then(async () => {
        const pcm = await m.stop().catch((e) => ((failed = e.message), null))
        const t = pcm && (await heard(pcm, false))
        said = [said, t ?? live].filter(Boolean).join(' ')
        live = ''
        draw()
      })
    }
    start() // listening at once: the key that got here was the go-ahead
    const tick = setInterval(() => mic && draw(), 1000)
    let go = await new Promise((resolve) => {
      this.recording = {
        key: (key, bound) => {
          if (key.name === 'escape' || (key.ctrl && key.name === 'c')) resolve(false) // Ctrl+C: as Esc (it stops the recording, never lost)
          else if (key.name === 'return' || bound === 'voice') resolve(true)
          else if (key.name === 'space') mic ? pause() : start()
        },
      }
    })
    clearInterval(tick)
    // the last part being transcribed: keys still wait (an Enter now would send half of it); Esc cancels
    this.recording = { key: (key) => (key.name === 'escape' || (key.ctrl && key.name === 'c')) && ((go = false), cancel.abort()) }
    if (!go) mic?.cancel(), (mic = null)
    else if (mic) (finishing = true), pause()
    await busy
    this.recording = null
    if (rl) [rl.line, rl.cursor] = [base.line, base.cursor] // the caller puts the words in
    const text = go ? words().trim() : ''
    log('voice', go ? text : '(cancelled)')
    this.notice(go && !text ? failed ?? 'heard nothing' : '', failed ? 8000 : 3000)
    if (keep) this.render()
    return text || null
  }

  #accept(it) {
    const rl = this.rl
    const gap = it.space && !/^\s/.test(rl.line.slice(it.end)) // a space already follows: no second one
    const v = it.value + (gap ? ' ' : '')
    rl.line = rl.line.slice(0, it.start) + v + rl.line.slice(it.end)
    rl.cursor = it.start + v.length + (it.space && !gap ? 1 : 0)
    rl._refreshLine()
    this.refreshMenu()
  }

  // Picker: move the highlight, skipping group headers. wrap false: stops at the ends (no headers: /select_model's)
  #move(d, wrap = true) {
    const m = this.menu
    if (!wrap) return (m.sel = Math.max(0, Math.min(m.items.length - 1, m.sel + d))), this.render()
    for (let i = 0, n = m.items.length; i < n; i++) {
      m.sel = (m.sel + d + n) % n
      if (!m.items[m.sel].header || m.items[m.sel].fold) break
    }
    this.render()
  }

  refreshMenu() {
    const m = this.menu
    if (!m.on || !this.rl) return
    const line = this.rl.line
    if (m.pick) {
      if (line !== m.pick.typed) m.pick.filterShut?.clear() // a new filter: all it matches open
      const was = m.items[m.sel]?.item
      const wasGroup = m.items[m.sel]?.header && m.items[m.sel].group
      m.items = pickView(m.pick.items, line, m.pick)
      const at = (it) => (it ? m.items.findIndex((x) => x.item && x.item === it) : -1)
      const keep = ((k) => (k !== -1 ? k : at(m.pick.items.find((i) => i.current))))(at(was)) // the one chosen, else (its list rebuilt: another tab) the one marked current
      // typing: the first whose name matches (a filter also matches descriptions: typing "no"
      // must not leave "Yes" chosen because its description says "knows")
      const words = line.toLowerCase().split(/\s+/).filter(Boolean)
      // /select_model's: what's typed shortened, the cursor stays on its model (one a search hid: back on it)
      const shorter = m.pick.grid && line.length < (m.pick.typed ?? '').length
      if (m.pick.grid && was?.key && at(was) === -1) m.pick.lost ??= was
      const back = shorter && m.pick.lost ? at(m.pick.lost) : -1
      const widened = shorter && (back !== -1 || at(was) !== -1)
      const named = words.length && line !== m.pick.typed && !widened ? m.items.findIndex((x) => x.item && !x.item.radio && words.every((w) => x.item.label.toLowerCase().includes(w))) : -1 // (not /select_model's choices: typing searches the models)
      m.pick.typed = line
      const header = wasGroup ? m.items.findIndex((x) => x.header && x.group === wasGroup) : -1 // a group folded or opened: still on its header
      m.sel = back !== -1 ? back : named !== -1 ? named : header !== -1 ? header : keep !== -1 ? keep : Math.max(0, m.items.findIndex((x) => !x.header || x.fold))
      if (m.items[m.sel]?.item?.key) m.pick.lost = null
      return this.render()
    }
    const items = m.off === line ? [] : (this.suggest?.(line, this.rl.cursor) ?? [])
    if (m.off !== line) m.off = null
    if (items.length !== m.items.length || items.some((x, i) => x.value !== m.items[i].value)) m.sel = 0
    m.items = items
    this.render()
  }

  #menuLines(cols, rows) {
    const m = this.menu
    const width = cols - 1
    const max = rows ?? (m.pick ? Math.max(5, (this.out.rows || 24) - 8) : MENU_ROWS)
    const first = Math.max(0, Math.min(m.sel - max + 1, m.items.length - max))
    const shown = m.items.slice(first, first + max)
    const pad = m.items.some((x) => x.header) ? '  ' : ''
    const w = Math.min(Math.max(0, ...shown.filter((x) => !x.header).map((x) => x.value.length)), 48)
    const lines = shown.map((x, i) => {
      if (x.header && x.fold && first + i === m.sel) {
        const plain = `${x.value}  ${x.count}`.slice(0, width - 2)
        return c.select(`${c.brand('❯')} ${c.bright(c.bold(x.value))}${c.muted(plain.slice(x.value.length))}${' '.repeat(Math.max(0, width - 2 - plain.length))}`)
      }
      if (x.header && x.raw) return fit(x.value, width) // already styled (/select_model's tabs and headings)
      if (x.header) return (x.fold ? '  ' : '') + c.accent(c.bold(x.value.slice(0, width))) + (x.count ? c.faint(`  ${x.count}`) : '')
      const room = width - 2 - pad.length
      // what's typed in a choice: its end, when it doesn't fit (the newest text and the cursor in sight)
      const typed = x.item?.own && x.item.text && w + 2 + String(x.desc).length > room
      const full = `${x.value.padEnd(w)}  ${typed ? `…${String(x.desc).slice(-(room - w - 3))}` : (x.desc ?? '')}`.trimEnd()
      const plain = full.length > room ? `${full.slice(0, room - 1)}…` : full // cut: said so
      const name = plain.slice(0, w)
      if (first + i !== m.sel) return `${pad}  ${c.text(name)}${c.faint(plain.slice(w))}`
      const row = `${c.brand('❯')} ${c.bright(c.bold(name))}${c.muted(plain.slice(w))}`
      return pad + c.select(row + ' '.repeat(Math.max(0, width - pad.length - 2 - plain.length))) // the whole row lit
    })
    const more = m.items.length - first - shown.length
    if (more > 0) lines.push(c.faint(`  … ${more} more`))
    const how = (m.pick?.multi ? '↑↓ move · Space tick · Alt+A all · Alt+N none · Enter take · Esc cancel · type to filter' : '↑↓ move · Enter choose · Esc cancel · type to filter') + (m.pick?.folded ? ' · ←→ fold' : '')
    if (m.pick) lines.unshift(c.faint(m.items.length ? how + this.autoHint() : `nothing matches "${this.rl.line}" · Esc cancel`))
    return lines
  }


  // initial: text already typed in, ready to edit. suggest: show the suggestion menu while typing.
  // A one-line message just above the input until `ms` pass or a key is pressed ('' hides it).
  // mark: what goes before it ('!' a warning; '' none, for a state like voice listening)
  notice(text, ms = 2000, mark = '') {
    if (!this.full) return text && this.out.isTTY && this.print(c.dim(text)) // no screen of its own (a plain terminal): a line, as before
    this.noticeText = text
    this.noticeMark = mark
    clearTimeout(this.noticeTimer)
    if (text) this.noticeTimer = setTimeout(() => this.notice(''), ms)
    this.render()
  }

  // Empties the input (Ctrl+C or Esc Esc with text in it). A message being typed is wiped, not lost: ↑ brings it
  // back (into history, as if sent). Not an answer to a question (a key, a name): those never go into history.
  clearInput() {
    if (!this.rl) return
    if (!this.asking || this.histOn) this.remember(this.rl.line)
    this.rl.line = ''
    this.rl.cursor = 0
    this.histAt = -1
    this.histFrom = null
    this.render()
  }

  // ↑/↓ inside a multi-line input: to the line above/below, same column. false at the first/last line.
  #moveLine(d) {
    const rl = this.rl
    const lines = rl.line.split('\n')
    if (lines.length < 2) return false
    let i = 0
    let start = 0
    while (i < lines.length - 1 && start + lines[i].length < rl.cursor) start += lines[i++].length + 1
    const j = i + d
    if (j < 0 || j >= lines.length) return false
    const col = rl.cursor - start
    const to = lines.slice(0, j).reduce((n, l) => n + l.length + 1, 0)
    rl.cursor = to + Math.min(col, lines[j].length)
    return true
  }

  // Earlier messages: d = 1 older, -1 newer; past the newest comes back what was being typed.
  #browse(d) {
    const rl = this.rl
    const h = this.history()
    const from = this.histAt === -1 && this.histFrom != null ? this.histFrom : this.histAt // edited a recalled one: on from where it was
    this.histFrom = null
    const at = Math.max(-1, Math.min(h.length - 1, from + d))
    if (at === this.histAt) return
    if (this.histAt === -1) this.draft = rl.line
    this.histAt = at
    rl.line = at === -1 ? (this.draft ?? '') : h[h.length - 1 - at]
    // going back: cursor on the last line; going forward: on the first, so ↑/↓ walk its lines next
    const nl = rl.line.indexOf('\n')
    rl.cursor = d > 0 || nl === -1 ? rl.line.length : nl
    if (this.menu.on) this.menu.off = rl.line // a recalled "/command" doesn't open the menu
  }

  // Sent messages, oldest first, kept in ~/.heart/history.json across runs.
  history() {
    if (!this.sentHistory) {
      try {
        this.sentHistory = JSON.parse(fs.readFileSync(path.join(HOME, 'history.json'), 'utf8')).filter((x) => typeof x === 'string')
      } catch {
        this.sentHistory = []
      }
    }
    return this.sentHistory
  }

  remember(line) {
    const h = this.history()
    if (!line.trim() || h.at(-1) === line) return
    h.push(line)
    if (h.length > 500) h.splice(0, h.length - 500)
    try {
      fs.mkdirSync(HOME, { recursive: true })
      fs.writeFileSync(path.join(HOME, 'history.json'), JSON.stringify(h), { mode: 0o600 })
    } catch {}
  }

  // history: this prompt's messages go into ↑/↓ history (only the main prompt, never answers like keys).
  // One question on screen at a time: a command run beside a task (onNow) and the task can both ask.
  // A question also waits for voice being recorded to end (its words go where they were going).
  async #free() {
    while ((this.full && this.asking) || this.recording) await new Promise((r) => (this.recording ? setTimeout(r, 200) : this.freed.push(r)))
  }

  ask(prompt, { initial = '', suggest = false, history = false } = {}) {
    const own = ownAsk.getStore() || this.inCommand // asked by a command you ran (its answer comes from a key, outside it): not echoed into the conversation
    if (this.dialog && !history) this.setDialog(null) // a question (a permission, a picker) needs you: the dialog makes way
    if (this.full && (this.asking || (this.recording && !history))) return this.#free().then(() => this.ask(prompt, { initial, suggest, history }))
    if (history && this.kept) [initial, this.kept] = [initial || this.kept, ''] // typed before a submit()
    this.stopSpin()
    const rl = this.#rl()
    if (history) this.mainPrompt = prompt
    if (history && this.ahead.length) {
      // all: every queued message as one (commands stay, run after, one each); else the first one
      const how = this.sendNow ?? (this.queueMode === 'one' ? 'first' : 'all')
      this.sendNow = null
      const msgs = this.ahead.filter((x) => !this.isCommand(x))
      const together = how === 'all' && msgs.length > 1
      const l = together ? msgs.join('\n\n') : this.ahead.shift()
      if (together) this.ahead = this.ahead.filter((x) => this.isCommand(x))
      log('input', `${prompt.trim()} ${l} (typed while working)`)
      this.remember(l) // in ↑'s history, as a message typed at the prompt is
      if (this.isCommand(l.trim())) return Promise.resolve(l) // a command: not echoed (its own output says what it did)
      const echo = prompt.replace(/^ /, '')
      this.inputMark = this.log.length - 1 // where this message starts, for /rewind
      this.write(echo + c.bright(l.replace(/\n/g, '\n' + ' '.repeat(width(echo.replace(/\x1b\[[0-9;]*m/g, ''))))) + '\n') // its lines under its first, as typed ones
      return Promise.resolve(l)
    }
    // a question in the middle of work: what's being typed for later waits until it's answered
    const draft = !history && rl.line ? [rl.line, (rl.line = ''), (rl.cursor = 0)][0] : ''
    // piped input: its lines are messages, not answers; nobody's there to answer
    if (!history && !rl.terminal) return this.write(prompt + c.dim('(no answer: the input is not a terminal)') + '\n'), Promise.resolve(null)
    if (this.queue.length) {
      const l = this.queue.shift()
      log('input', `${prompt.trim()} ${/api key/i.test(prompt) && l ? `${l.slice(0, 4)}…(${l.length} chars)` : l}`) // never log keys
      this.write(prompt + l + '\n')
      return Promise.resolve(l)
    }
    if (this.closed) return Promise.resolve(null)
    if (this.busySince && this.busyTask && !history && !ownAsk.getStore()) this.onWaiting?.(prompt) // asked mid-task: you may be away (a notification, Telegram); a command you just ran (rewind's list…): you're right here
    this.menu.on = Boolean(suggest && (this.suggest || this.menu.pick) && this.full)
    this.histOn = history
    if (!(history && rl.line && this.histAt >= 0)) (this.histAt = -1), (this.draft = ''), (this.histFrom = null) // going through them while it worked: still there, what you'd typed too
    if (this.full) {
      this.asking = true
      this.askedAt = Date.now()
      this.render() // cursor to the input row
    }
    rl.setPrompt(prompt)
    rl.prompt(true) // keep the cursor where it is: text typed while the model worked stays put, cursor and all (rl.prompt() would snap it to 0)
    // put in the box as it is: typed in (rl.write), each line break would be an Enter
    if (initial && rl.terminal && this.full) [rl.line, rl.cursor] = [initial, initial.length]
    else if (initial && rl.terminal) rl.write(initial.replace(/\n/g, ' '))
    if (this.menu.on) this.refreshMenu()
    else this.render()
    return new Promise((resolve) =>
      this.waiters.push((l) => {
        this.menu.items = []
        this.menu.on = false
        if (history && l) this.remember(l)
        this.histOn = false
        const said = this.menu.pick ? (this.menu.pick.chosen?.label ?? '(cancelled)') : (l ?? '(cancelled)')
        log('input', `${prompt.trim()} ${/api key/i.test(prompt) && l ? `${l.slice(0, 4)}…(${l.length} chars)` : said}`) // never log keys
        if (l !== null && !rl.terminal) this.out.write(l + '\n')
        if (this.full) {
          this.asking = false
          if (this.busySince) this.waited += Date.now() - this.askedAt // waiting on you isn't HeartCode working
          this.scroll = 0
          const pick = this.menu.pick
          const echo = prompt.replace(/^ /, '') // the input's margin isn't part of the conversation
          this.inputMark = this.log.length - 1 // where this message starts, for /rewind
          const said = (x) => (x.own && x.text?.trim() ? x.text.trim() : x.label) // their own answer: what they typed
          const picked = Array.isArray(pick?.chosen) ? pick.chosen.map(said).join(', ') : pick?.chosen && said(pick.chosen)
          if (pick?.quiet || own) this.render()
          else if (pick) this.write(echo + (picked ?? c.dim(pick.closedAs ?? 'cancelled')) + (pick.auto?.fired ? c.dim(` · no answer in ${pick.auto.secs}s: ${pick.auto.fired === 'theirs' ? 'the typed one' : 'the recommended one'}`) : '') + '\n')
          else if (l !== null && history && this.isCommand(l.trim()) && !/^\s*\/skill:/.test(l)) this.notice(/^\S+/.exec(l.trim())[0], 3000, '›') // a command isn't part of the conversation: its name for a moment (not its arguments: maybe a key)
          else if (l?.trim()) this.write(echo + c.bright(l.replace(/\n/g, '\n' + ' '.repeat(width(echo.replace(/\x1b\[[0-9;]*m/g, ''))))) + '\n')
          else this.render()
        }
        if (draft) [rl.line, rl.cursor] = [draft, draft.length]
        resolve(l)
        this.freed.shift()?.()
      }),
    )
  }

  // as: what the dialog it closes says it came to (the default: cancelled)
  cancelAsk(as) {
    if (as && this.menu.pick) this.menu.pick.closedAs = as
    for (const w of this.waiters.splice(0)) w(null)
  }

  // Interactive list: type to filter, ↑↓ move, Enter chooses, Esc cancels (→ null).
  // items: [{ label, desc?, group?, current? }]; without full screen, a numbered list.
  // multi: tick several with Space; returns the ticked items (an array), or null.
  // quiet: the question and answer aren't left in the conversation (a question before it starts).
  // fixed: a dialog: no typing to filter, no other keys meanwhile.
  // ctrlC: Ctrl+C closes it too, like Esc (not the first half of quitting).
  // auto: { item, secs }: nobody answers for secs seconds (each key starts the wait again) → item is chosen.
  // tabs: a row of tabs above it (several questions); nav: ←/→ (Tab, Shift+Tab) close it with { nav: -1 | 1 }.
  // fold: { open: [groups] }: the groups fold, all shut but those
  async pick(title, items, { filter = '', multi = false, quiet = false, fixed = false, body = '', auto = null, tabs = '', nav = false, ctrlC = false, fold = null, grid = null } = {}) {
    if (!this.full) {
      items.forEach((it, i) => this.print(`  ${i + 1}. ${it.group ? `${it.group} · ` : ''}${it.label}${it.desc ? '  ' + c.dim(it.desc) : ''}`))
      const a = await this.ask(`${title} ${c.dim(multi ? '(numbers, like 1,3)' : '(number)')}: `)
      this.autoPicked = a === null && Boolean(auto) && !this.rl.terminal && 'nobody' // piped input: nobody's there to answer, so the recommended one (Esc stays no answer)
      if (this.autoPicked) return multi ? [auto.item] : auto.item
      if (!multi) return items[Number(a) - 1] ?? null
      const chosen = String(a ?? '').split(/[\s,]+/).map((n) => items[Number(n) - 1]).filter(Boolean)
      return chosen.length ? chosen : null
    }
    await this.#free()
    if (multi) for (const it of items) if (!it.only) it.checked ??= false
    const folded = fold && new Set(items.map((x) => x.group).filter((g) => g && !fold.open?.includes(g)))
    this.menu.pick = { items, chosen: null, multi, quiet, fixed, body, tabs, nav, ctrlC, folded, grid, auto: auto && { ...auto } }
    this.autoPicked = false // chosen for the user (nobody answered in time), for the caller to say so
    if (auto) {
      this.#armAuto()
      this.autoTick = setInterval(() => this.menu.pick?.auto && this.render(), 1000) // the countdown in the hint
    }
    try {
      await this.ask(`${c.bold(title)} ${c.dim('›')} `, { suggest: true, initial: filter })
      return this.menu.pick.chosen
    } finally {
      clearTimeout(this.menu.pick?.auto?.timer)
      clearInterval(this.autoTick)
      this.menu.pick = null
    }
  }

  // /select_model's one screen (app.js selectModels builds spec), for this project only (every project: the settings
  // page): the mode (Tab); a tab per role (orchestrator mode: Orchestrator, Workers; manual: Models), each with one
  // of: same as every project, automatic, or these models (the ones picked, in the order they take over). Typing
  // searches; Enter picks (or chooses) the row; Alt+S saves what's shown; Esc clears the search, then closes unsaved.
  // → { mode, values: { role: 'global' | 'auto' | [keys] } }
  async selectModels(spec) {
    if (!this.full) return null
    const SLOTS = { orchestrator: ['orchestrators', 'workers'], manual: ['session'] }
    const AUTO = { orchestrators: ['HeartCode picks the best', 'the best of yours; the next takes over when one fails'], workers: ["The orchestrator's models"], session: ['All of them, in list order', 'the next takes over when one fails'] }
    const SHORT = { global: 'as every project', auto: { orchestrators: 'HeartCode picks', workers: "orchestrator's", session: 'all of them' } }
    const g = { mode: spec.mode, col: 0, choice: {}, ticks: {}, was: {}, models: spec.models, total: spec.models.length }
    for (const k of ['orchestrators', 'workers', 'session']) {
      const v = spec.saved[k]
      g.choice[k] = Array.isArray(v) ? 'choose' : v === 'auto' || v === 'orchestrators' ? 'auto' : 'global'
      g.ticks[k] = Array.isArray(v) ? [...v] : []
    }
    g.cols = () => SLOTS[g.mode]
    g.role = () => g.cols()[Math.min(g.col, g.cols().length - 1)]
    const twice = new Set(spec.models.map((m) => m.model).filter((x, i, l) => l.indexOf(x) !== i))
    g.nameOf = (key) => ((m) => (!m ? key : twice.has(m.model) ? key : m.model))(spec.models.find((m) => m.key === key)) // a name two providers have: provider/model
    g.label = (k, r) => (r === 'global' ? 'Same as every project' : r === 'auto' ? AUTO[k][0] : 'These models')
    g.short = (k) => (g.choice[k] === 'choose' ? (g.ticks[k].length ? `${g.ticks[k].length} picked` : 'none picked') : g.choice[k] === 'global' ? SHORT.global : SHORT.auto[k])
    // workers on "the orchestrator's models": the ones the Orchestrator tab has now, named
    const orchNow = () => (g.choice.orchestrators === 'choose' && g.ticks.orchestrators.length ? g.ticks.orchestrators.map(g.nameOf).join(', ') : g.choice.orchestrators === 'global' ? spec.globalSays.orchestrators : "HeartCode's pick, the best of yours")
    g.says = (k, r) => (r === 'global' ? spec.globalSays[k] : r === 'auto' ? (k === 'workers' ? `they do the jobs too: ${orchNow()}` : AUTO[k][1]) : 'none yet: Enter on a model below picks it')
    const items = [{ label: 'global', radio: 'global' }, { label: 'auto', radio: 'auto' }, { label: 'choose', radio: 'choose' }, ...spec.models.map((m) => ({ label: m.model, group: m.provider, key: m.key, desc: m.desc, using: m.current }))]
    // the choice in force is "current": where the cursor starts (and goes, from a choice, on another tab)
    g.aim = () => items.forEach((x) => (x.current = Boolean(x.radio) && x.radio === g.choice[g.role()]))
    if (spec.focus === 'workers' && spec.mode === 'orchestrator') g.col = 1
    g.move = (d) => g.cols().length > 1 && ((g.col = (g.col + d + 2) % 2), g.aim())
    g.toggleMode = () => ((g.mode = g.mode === 'orchestrator' ? 'manual' : 'orchestrator'), (g.col = 0), g.aim())
    // picks: the first one picked makes them the choice; the last one unpicked brings back the choice before
    const picked = (k) => {
      const l = g.ticks[k]
      if (l.length && g.choice[k] !== 'choose') (g.was[k] = g.choice[k]), (g.choice[k] = 'choose')
      else if (!l.length && g.choice[k] === 'choose') g.choice[k] = g.was[k] ?? 'auto'
      g.aim()
    }
    g.space = (it) => {
      const k = g.role()
      if (it.radio) return (g.choice[k] = it.radio), delete g.was[k], g.aim()
      if (!it.key) return
      const l = g.ticks[k]
      l.includes(it.key) ? l.splice(l.indexOf(it.key), 1) : l.push(it.key) // picked: last in the order
      picked(k)
    }
    g.all = (yes, shown) => {
      const k = g.role()
      const l = g.ticks[k]
      for (const m of spec.models) if (!shown || shown.has(m.key)) yes ? !l.includes(m.key) && l.push(m.key) : l.includes(m.key) && l.splice(l.indexOf(m.key), 1)
      picked(k)
    }
    // Alt+↑↓ on a picked model: earlier or later in the order they take over (the row stays where it is)
    g.order = (it, d) => {
      const l = g.ticks[g.role()]
      const at = l.indexOf(it?.key)
      if (g.role() === 'workers' || at < 0 || at + d < 0 || at + d >= l.length) return
      ;[l[at], l[at + d]] = [l[at + d], l[at]]
    }
    g.result = () => ({ mode: g.mode, values: Object.fromEntries(g.cols().map((k) => [k, g.choice[k] === 'choose' ? [...g.ticks[k]] : k === 'workers' && g.choice[k] === 'auto' ? 'orchestrators' : g.choice[k]])) }) // workers: "the orchestrator's models", said as such
    g.aim()
    const start = JSON.stringify(g.result())
    g.dirty = () => JSON.stringify(g.result()) !== start // something changed since it opened: Alt+S saves it, Esc drops it
    return this.pick(`Models for ${spec.where}`, items, { grid: g })
  }

  // The wait of a pick with auto, from now: a key starts it again (debounced); at its end the item is chosen.
  #armAuto() {
    const a = this.menu.pick.auto
    clearTimeout(a.timer)
    a.until = Date.now() + a.secs * 1000
    a.timer = setTimeout(() => {
      const pick = this.menu.pick
      if (pick?.auto !== a) return
      if (this.out.hidden) return this.#armAuto() // a tab in the background: you haven't seen it yet
      const ticked = pick.items.filter((x) => x.checked)
      const typed = pick.items.find((x) => x.own && x.text?.trim()) // their own answer, typed but not sent
      a.fired = this.autoPicked = (pick.multi ? ticked.length : typed) ? 'theirs' : true
      pick.chosen = pick.multi ? (ticked.length ? ticked : [a.item]) : (typed ?? a.item)
      this.rl.line = ''
      this.rl.cursor = 0
      this.ttyWrite('\r', { name: 'return' })
    }, a.secs * 1000)
    this.render()
  }

  // A tab comes on screen: its question's wait starts now.
  resumeAuto() {
    if (this.menu.pick?.auto) this.#armAuto()
  }

  autoHint() {
    const a = this.menu.pick?.auto
    return a ? ` · recommended in ${Math.max(0, Math.ceil((a.until - Date.now()) / 1000))}s` : ''
  }

  // A pick that chooses by itself (auto): how long until it does, and what it will do then.
  autoLine() {
    const pick = this.menu.pick
    const a = pick?.auto
    if (!a) return ''
    const theirs = pick.items.some((x) => x.checked || (x.own && x.text?.trim())) // ticked or typed: that's what goes
    return `◷ ${Math.max(0, Math.ceil((a.until - Date.now()) / 1000))}s · then ${theirs ? 'the typed answer is sent' : (a.say ?? 'the recommended answer is chosen')} · a key restarts it`
  }

  setPermission(mode) {
    log('permissions', mode)
    if (mode === 'plan' && this.permission !== 'plan') this.beforePlan = this.permission // what plan mode asks like, and goes back to
    this.leftPlan = null
    this.permission = mode
    this.onPermission?.(mode)
    this.render()
  }

  // Shift+Tab: the next mode; plan goes back to the mode before it, and the next press goes on after plan.
  cyclePermission() {
    if (this.permission === 'plan' && this.beforePlan && this.beforePlan !== 'plan') return this.setPermission(this.beforePlan), (this.leftPlan = this.beforePlan)
    const at = this.leftPlan === this.permission ? 'plan' : this.permission
    this.setPermission(PERMISSIONS[(PERMISSIONS.findIndex(([p]) => p === at) + 1) % PERMISSIONS.length][0])
  }

  // kind: 'edit', 'command' or 'read'. true = yes, false = no, string = "no, and here is why"
  // kind 'read' (web search and fetch): asked like a command, but never in plan mode, which is for
  // looking around. Otherwise plan mode asks as the mode before it did (only reading tools get here).
  async confirm(question, kind = 'edit') {
    if (kind === 'read' && this.permission === 'plan') return true
    const mode = this.permission === 'plan' ? (this.beforePlan ?? 'ask') : this.permission
    if (!asks(mode, this.overrides, kind)) return true // the level's switches, and the user's changes to them (permissions.js); setup files: asked unless it runs everything (tools.js SETUP_FILES)
    if (this.full) {
      this.askAbout = true // the dialog shows what it's about (the diff, the command) above the choices
      try {
        return await this.#confirmFull(question)
      } finally {
        this.askAbout = false
      }
    }
    const a = await this.ask(`${c.yellow('?')} ${question} ${c.dim('[Y/n or type feedback]')} `)
    if (a === null && !this.rl.terminal) return `Not allowed: HeartCode's input is not a terminal, so nobody can approve this. Don't retry it; say in your reply what you would have done.`
    if (a === null) return false
    const t = a.trim()
    if (/^(y|yes)?$/i.test(t)) return true
    if (/^(n|no)$/i.test(t)) return false
    return t
  }
  async #confirmFull(question) {
    const opts = [
      { label: 'Yes', value: true },
      { label: "Yes, and don't ask again", value: 'all' },
      { label: 'No', value: false },
      { label: 'No, and tell the model what to do instead', desc: 'type it here', value: 'why', own: true }, // typed in its row, as ask_user's "Something else"
    ]
    const got = await this.pick(`${c.yellow('?')} ${question}`, opts)
    const a = got?.value ?? false
    if (a === 'all') this.permission === 'plan' ? ((this.beforePlan = 'all'), this.onPermission?.('plan')) : this.setPermission('all') // plan mode stays: it goes on to 'all' afterwards (onPermission: the engine's copy follows)
    if (a !== 'why') return Boolean(a)
    return got.text?.trim() || false
  }

  write(s) {
    if (!this.full) this.stopSpin() // inline, the spinner shares the line; full screen it has its own row
    if (!s) return
    s = safeText(s) // what a file, a page, a command or the model wrote can't drive the terminal
    this.tail = (this.tail + s.replace(/\x1b\[[0-9;]*m/g, '')).slice(-2)
    if (!this.full) return this.out.write(s)
    // The screen draws each line on its own, so a style still open at a line break is reopened
    // on the next line (a multi-line thinking block stays grey and italic).
    const parts = s.replace(/\r/g, '').split('\n')
    parts.forEach((part, k) => {
      if (k) this.log.push(sgrPrefix(this.sgr))
      if (this.thinkMark && part.trim() && !plainOf(this.log.at(-1)).trim()) {
        this.log[this.log.length - 1] = this.thinkMark + this.log.at(-1)
        this.thinkMark = TB
      }
      this.log[this.log.length - 1] += part
      this.sgr = sgrState(this.sgr, part)
    })
    if (!this.pending) {
      this.pending = true
      setImmediate(() => {
        this.pending = false
        this.render()
      })
    }
  }
  // A /command's output is taken back out of the conversation once it's done (nothing of a command
  // stays): one line shown as a notice for a moment, more in a box (Esc closes). Not when the command
  // put another conversation on the screen (/resume, /clear_chat…): that's what it's for.
  mark() {
    return { log: this.log, at: this.log.length - 1, base: this.log.at(-1), tail: this.tail, sgr: this.sgr }
  }
  unmark(m, title) {
    if (this.log !== m.log || this.log.length <= m.at || !this.log[m.at].startsWith(m.base)) return this.render()
    const text = [this.log[m.at].slice(m.base.length), ...this.log.slice(m.at + 1)].join('\n').replace(/[\u2063\u2064]/g, '').replace(/^(\s*\n)+|\s+$/g, '')
    this.log.length = m.at + 1
    this.log[m.at] = m.base
    this.dirty(m.at)
    Object.assign(this, { tail: m.tail, sgr: m.sgr })
    const lines = text ? text.split('\n') : []
    if (lines.length === 1 || (lines.length && this.dialog)) this.notice(lines[0], 8000, '›') // a command's answer isn't the conversation's: above the input until a key
    else if (lines.length) this.showText(title, text, title)
    else this.render()
  }
  // A blank line before a new block, unless there already is one.
  gap() {
    if (this.tail && this.tail !== '\n\n') this.write(this.tail.endsWith('\n') ? '\n' : '\n\n')
  }
  print(s = '') {
    // a command run beside a task: its line above the input for a moment, not in the conversation
    if (ownAsk.getStore() && this.full) return this.notice(String(s).split('\n').filter((l) => l.trim()).at(-1)?.replace(/\x1b\[[0-9;]*m/g, '').trim() ?? '', 8000, '›')
    this.write(s + '\n')
  }
  // A step: one line that says what it does, at what, and (once its result is in) how it went:
  //   ● Read src/app.js            while it runs (the ● spins)
  //   ✓ Read src/app.js · 90 lines  worked;  ✗ … · file not found  failed;  ⊘ … · declined  not done
  // Steps of one kind in a row that worked (reads, searches, lists, fetches) are one entry, counted:
  //   ✓ Read 8 files · 237 lines
  //     in src/: app.js, util.js, … +3 more
  // a failed one stands on its own line. The same call again right after it: counted (×2) on its line.
  // who: the model that made the call, named only when it changes. sub: a helper's label (its steps
  // are indented under it, kept apart from the others')
  // note: says what happened (learned, reviewed, removed), no result to wait for; ok false: a bad one
  step(name, detail = '', who = '', { sub = '', note = false, ok = true } = {}) {
    detail = String(detail ?? '').replace(/\s*[\r\n\t]+\s*/g, ' ') // one line (a multi-line command): a step is a row, and a break in it scrambles the rows around it
    const key = sub
    if (note) {
      if (this.afterBlock) this.gap()
      this.afterBlock = false
      return this.print(this.#stepLines({ name, label: STEP_NAMES[name] ?? name.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()), sub, items: [{ detail, texts: [], done: true, ok }] })[0])
    }
    this.finishSteps(key) // one before it still without a result: done
    this.stepWho ??= new Map()
    if (who && who === this.stepWho.get(key)) who = '' // the model's name only when another one takes the next step
    else if (who) this.stepWho.set(key, who)
    if (this.full) {
      this.steps ??= new Map()
      const was = this.steps.get(key)
      const last = was && was.log === this.log && !plainOf(this.log.at(-1)) && this.log.length - 2 === was.end && was.items.every((i) => i.done && i.ok && !i.refused)
      if (last && was.name === name && was.items.length === 1 && was.items[0].detail === detail) {
        was.count = (was.count ?? 1) + 1
        Object.assign(was.items[0], { done: false, texts: [] })
        return this.#drawStep(was)
      }
      if (last && was.name === name && GROUPS[name]) {
        was.items.push({ detail, texts: [] })
        return this.#drawStep(was)
      }
    }
    if (this.afterBlock) this.gap()
    this.afterBlock = false
    const st = { name, label: STEP_NAMES[name] ?? name.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()), who, sub, items: [{ detail, texts: [] }], log: this.log }
    st.at = st.end = this.log.length - 1 // the line it's on (the open line, written next)
    this.steps?.set(key, st)
    this.print(this.#stepLines(st)[0])
    this.liveStep = this.log[st.at] // its ● spins until its result (#rows)
  }
  // What the running step prints so far (a command's last lines), under it while it runs, in the rows
  // its result leaves there; not kept in the conversation. null: none.
  liveOutput(lines) {
    this.liveOut = lines?.length ? lines : null
    this.render()
  }
  // The outcome of the last step (of this helper, sub): text (a few words); ok false: it failed;
  // refused: not done (declined, held); none: found nothing (said, not a failure); n, unit: what it
  // got, summed over a group (90 lines, 12 matches); files: the files a search found them in.
  // Called again for the same step: its words are added (an edit: "formatted with prettier").
  result(text = '', { ok = true, refused = false, none = false, n, unit, files, sub = '' } = {}) {
    text = String(text ?? '').replace(/\s*[\r\n\t]+\s*/g, ' ') // one line, as the step's
    this.liveOut = null
    const st = this.steps?.get(sub)
    const item = st?.items.at(-1)
    if (!this.full || !st || st.log !== this.log) {
      if (!text) return
      this.liveStep = null
      return this.print(`${sub ? '    ' : '  '}${!ok ? c.err('✗') : refused ? c.warn('⊘') : c.ghost('⎿')} ${c.faint(text)}`)
    }
    if (text && !item.texts.includes(text)) item.texts.push(text)
    Object.assign(item, { done: true, ok: item.ok !== false && ok, refused: item.refused || refused, none: none && !item.n, n: n ?? item.n, unit: unit ?? item.unit, files: files ?? item.files })
    // a failed or refused one in a group: out of it, on its own line under it
    if (st.items.length > 1 && (!item.ok || item.refused)) {
      st.items.pop()
      this.#drawStep(st)
      const own = { ...st, who: '', items: [item], count: 1, at: this.log.length - 1, end: this.log.length - 1 }
      this.steps.set(sub, own)
      this.print(this.#stepLines(own)[0])
      return this.render()
    }
    this.#drawStep(st)
  }
  // Steps still waiting for a result (one that never gets one, the work stopped): shown as done.
  // key: only that helper's (undefined: all)
  finishSteps(key) {
    for (const [k, st] of this.steps ?? []) {
      if ((key !== undefined && k !== key) || st.log !== this.log || st.items.every((i) => i.done)) continue
      for (const i of st.items) if (!i.done) Object.assign(i, { done: true, ok: i.ok !== false })
      this.#drawStep(st)
    }
  }
  // a step's line(s) in the conversation, again (its state changed)
  #drawStep(st) {
    const lines = this.#stepLines(st)
    const had = st.end - st.at + 1
    this.log.splice(st.at, had, ...lines)
    this.dirty(st.at)
    st.end = st.at + lines.length - 1
    this.liveStep = st.items.some((i) => !i.done) ? this.log[st.at] : null
    this.render()
  }
  #stepLines(st) {
    const pad = st.sub ? '  ' : ''
    const name = st.sub ? `${st.sub} › ${st.label}` : st.label
    const who = st.who ? c.faint(` · ${st.who}`) : ''
    const items = st.items
    const running = items.find((i) => !i.done)
    const icon = (x) => (running ? c.running('●') : !x.ok ? c.err('✗') : x.refused ? c.warn('⊘') : x.none ? c.faint('✓') : c.ok('✓'))
    const words = (x) => (x.texts.length ? x.texts.join(' · ') : '')
    if (items.length === 1) {
      const x = items[0]
      const said = words(x)
      const paint = !x.ok ? c.err : x.refused ? c.warn : c.faint
      // one row: a long detail (a command) is cut so the rest (its result, the model's name) stays on it
      const rest = width(`${pad}  ${name} `) + width(plainOf(who)) + (said && !running ? width(` · ${said}`) : 0) + (st.count > 1 ? 4 : 0)
      const room = Math.max(20, (this.out.columns || 100) - 2 - rest)
      const detail = x.detail && width(x.detail) > room ? `${fit(x.detail.replace(/\s+/g, ' '), room - 1)}…` : x.detail
      return [`${pad}${icon(x)} ${(running || x.ok ? c.accent : c.err)(c.bold(name))}${detail ? ` ${c.info(detail)}` : ''}${st.count > 1 ? c.faint(` ×${st.count}`) : ''}${said && !running ? paint(` · ${said}`) : ''}${who}`]
    }
    // a group: how many, what they got in all; then what each was at, on one row
    const [verb, one, many, doing] = GROUPS[st.name]
    const sum = items.reduce((a, i) => a + (i.n ?? 0), 0)
    const unit = items.find((i) => i.unit)?.unit
    const files = new Set(items.flatMap((i) => i.files ?? []))
    const got = running ? `${doing} ${running.detail}…` : [sum && unit ? `${sum} ${sum === 1 ? (ONE[unit] ?? unit) : unit}` : 'nothing found', files.size ? `in ${files.size} file${files.size === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ')
    const head = `${pad}${icon(items[0])} ${c.accent(c.bold(`${st.sub ? `${st.sub} › ` : ''}${verb} ${items.length} ${many}`))}${c.faint(` · ${got}`)}${who}`
    // the folder they share said once, then the names
    const all = items.map((i) => i.detail)
    const dirs = all.map((d) => d.slice(0, d.lastIndexOf('/') + 1))
    const dir = (st.name === 'read_file' || st.name === 'list_files') && dirs.every((d) => d && d === dirs[0]) ? dirs[0] : '' // all in one folder
    const names = all.map((d) => d.slice(dir.length))
    const room = Math.max(20, (this.out.columns || 80) - pad.length - 4 - (dir ? dir.length + 5 : 0))
    let list = ''
    for (let k = 0; k < names.length; k++) {
      const more = names.length - k - 1 ? `, +${names.length - k - 1} more` : ''
      const next = list ? `${list}, ${names[k]}` : names[k]
      if (width(next + more) > room && list) {
        list += `, +${names.length - k} more`
        break
      }
      list = next
    }
    return [head, `${pad}    ${dir ? c.faint(`in ${dir}: `) : ''}${c.info(list)}`]
  }
  // another model takes over: one dim shape for all of them (not a warning: nothing to do)
  handover(to, why) {
    log('warn', `${to} takes over: ${why}`)
    this.print(c.faint(`↻ ${to} takes over · ${why}`))
  }
  warn(text) {
    log('warn', text)
    this.print(`${c.warn('!')} ${c.warn(text)}`)
  }

  spinner(label) {
    this.label = label
    if (this.requestSince?.()) this.tokenAt = Date.now() // changed during a request: something came (a tool call being written)
    if (!this.out.isTTY || this.timer) return
    let i = 0
    const tick = () => {
      this.frame++
      if (this.full) this.render()
      else this.out.write(`\r\x1b[K${c.running(FRAMES[i++ % FRAMES.length])} ${c.dim(this.#label())}`)
    }
    this.timer = setInterval(tick, 80)
    tick()
  }
  // The spinner's text; a function label is re-read every frame (for countdowns).
  #label() {
    return typeof this.label === 'function' ? this.label() : this.label
  }

  // A request failed and will be retried in `ms`: show why and count down. null = it worked again.
  // next: the model it goes on to (the model list on the settings page)
  retrying(err, ms, attempt, next) {
    if (!err) {
      if (this.beforeRetry !== undefined) this.spinner(this.beforeRetry)
      this.beforeRetry = undefined
      return
    }
    this.beforeRetry ??= typeof this.label === 'function' ? 'thinking' : this.label || 'thinking'
    const until = Date.now() + ms
    // why first, short: "cannot reach http://127.0.0.1:47329/v1/chat/completions (ECONNREFUSED)" → "can't reach 127.0.0.1:47329"
    let why = shortError(err).replace(/^cannot reach (\S+)(?: \([^)]*\))?/, (m, u) => `can't reach ${URL.canParse(u) ? new URL(u).host : u}`)
    if (why.length > 80) why = `${why.slice(0, 79)}…`
    const left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000)) * 1000
    const who = this.waitingFor?.()
    if (next) return this.spinner(() => `⚠ ${who ? `${who}: ` : ''}${why} · trying ${next.model}${left() ? ` in ${short(left())}` : ''}`)
    this.spinner(() => `⚠ ${who ? `${who}: ` : ''}${why} · trying again in ${short(left())} (try ${attempt})`)
  }

  stopSpin() {
    if (!this.timer) return
    if (this.busySince) return void (this.label = 'working') // still busy: keep spinning, generically
    clearInterval(this.timer)
    this.timer = null
    this.liveStep = null
    if (this.full) this.render()
    else this.out.write('\r\x1b[K')
  }

  // Full screen: from the moment work starts until it's done (a task, a probe, a command), the
  // spinner row stays on, whatever gets printed meanwhile. It steps aside while asking the user.
  // later: the spinner only if it's still at work then (a command that answers at once shows none)
  // task: the model at work (not a command you ran): its questions may tell you (onWaiting)
  busy(later = 0, { task = true } = {}) {
    if (!this.full) return
    this.busyTask = task
    this.busySince = Date.now()
    this.waited = 0
    clearTimeout(this.busyLater)
    if (!later) return this.spinner('working')
    this.busyLater = setTimeout(() => this.busySince && !this.timer && this.spinner('working'), later)
    this.busyLater.unref?.()
  }
  // time spent on the work so far, without the time it waited for your answers
  worked() {
    return Date.now() - this.busySince - this.waited - (this.asking ? Date.now() - this.askedAt : 0)
  }
  idle() {
    this.finishSteps()
    clearTimeout(this.busyLater)
    this.busySince = null
    this.stopSpin()
  }

  close() {
    if (this.onExit) process.off('exit', this.onExit)
    this.busySince = null // closing ends any work in progress: the spinner stops too
    clearInterval(this.dialogTimer)
    this.stopSpin()
    this.rl?.close()
    this.leaveFullscreen()
  }
}

// Line diff: trims the common prefix/suffix, then LCS on what is left.
export function diffLines(a, b) {
  const A = a.split('\n')
  const B = b.split('\n')
  let p = 0
  while (p < A.length && p < B.length && A[p] === B[p]) p++
  let s = 0
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++
  const x = A.slice(p, A.length - s)
  const y = B.slice(p, B.length - s)
  const mid = []
  if (x.length * y.length > 4e6) {
    // ponytail: huge rewrites shown as remove-all/add-all; real Myers diff if that matters
    for (const l of x) mid.push(['-', l])
    for (const l of y) mid.push(['+', l])
  } else {
    const m = y.length + 1
    const dp = new Uint32Array((x.length + 1) * m)
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        dp[i * m + j] = x[i] === y[j] ? dp[(i + 1) * m + j + 1] + 1 : Math.max(dp[(i + 1) * m + j], dp[i * m + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        mid.push([' ', x[i++]])
        j++
      }
      else if (dp[(i + 1) * m + j] >= dp[i * m + j + 1]) mid.push(['-', x[i++]])
      else mid.push(['+', y[j++]])
    }
    while (i < x.length) mid.push(['-', x[i++]])
    while (j < y.length) mid.push(['+', y[j++]])
  }
  return [...A.slice(0, p).map((l) => [' ', l]), ...mid, ...A.slice(A.length - s).map((l) => [' ', l])]
}

export function renderDiff(ops, title, useColor = color, context = 3, maxLines = 200) {
  const show = new Array(ops.length).fill(false)
  ops.forEach(([t], i) => {
    if (t === ' ') return
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) show[k] = true
  })
  const add = ops.filter(([t]) => t === '+').length
  const del = ops.filter(([t]) => t === '-').length
  const paintIf = (f, s) => (useColor ? f(s) : s)
  const out = [paintIf(c.ghost, '── ') + paintIf((x) => c.info(c.bold(x)), title) + ' ' + paintIf(c.ok, `+${add}`) + ' ' + paintIf(c.err, `-${del}`)]
  let gap = false
  let n = 0
  for (let i = 0; i < ops.length; i++) {
    if (!show[i]) {
      gap = true
      continue
    }
    if (gap && out.length > 1) out.push(paintIf(c.ghost, '  ⋯'))
    gap = false
    if (++n > maxLines) {
      out.push(paintIf(c.faint, `  … ${ops.slice(i).filter(([t]) => t !== ' ').length} more changed lines`))
      break
    }
    const [t, l] = ops[i]
    out.push(t === '+' ? paintIf(c.ok, `+ ${l}`) : t === '-' ? paintIf(c.err, `- ${l}`) : paintIf(c.faint, `  ${l}`))
  }
  return out.join('\n')
}
