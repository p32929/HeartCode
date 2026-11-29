// Saved conversations: one file per chat in the project's .heartcode/sessions, written after every
// message, so a chat can be resumed later and rewound to any earlier message (conversation, files,
// or both). It stays with the project; the folder ignores itself in git (conversations can hold
// secrets). Sessions from before (~/.heart/sessions) still list, and move over when next saved.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { HOME, projectDir, readJson, writeJson } from './config.js'

const LEGACY = path.join(HOME, 'sessions') // where they all were; also where one goes if its project folder can't be written
const INDEX = path.join(HOME, 'sessions.json') // id → its folder, so --resume <id> and an editor's session/load work from anywhere

// The project a chat belongs to: a worktree's (<top>/.heartcode/worktrees/<name>) is its top's,
// so removing the worktree doesn't take its sessions with it.
const projectOf = (root) => path.resolve(root).replace(/[\\/]\.heartcode[\\/]worktrees[\\/][^\\/]+$/, '')
function dirOf(root) {
  const dir = projectDir(projectOf(root), 'sessions')
  if (!fs.existsSync(path.join(dir, '.gitignore'))) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '.gitignore'), '*\n')
  }
  return dir
}

// A chat: what the model has seen (messages for tool mode, history for guided mode), what the
// screen showed (log), and per message ("turn") where each of those stood and the files as they
// were before HeartCode first changed them in that turn (null = the file didn't exist).
export function newChat(root) {
  const now = new Date()
  const id = `${now.toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${Math.random().toString(36).slice(2, 6)}`
  return { id, root, created: now.toISOString(), updated: now.toISOString(), title: '', messages: null, history: [], turns: [], log: [] }
}

// The big parts that never change once made (the conversation as it was before each compaction, and
// files as they were before a message changed them, kept for /rewind) each go in a file of their own
// beside the session (<id>.parts/<hash>.json), written once; the session's file has { $part: hash }
// in their place. A save then writes what changes, not the whole history again at every step.
const PART_MIN = 4096 // a file copy smaller than this stays in the session's file
const known = new WeakMap() // what's already a part: a snapshot → its hash; a turn's files → Map(rel → { len, hash })
const partsOf = (file) => file.replace(/\.json$/, '.parts')

function putPart(dir, value, used) {
  const text = JSON.stringify(value)
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 24)
  const f = path.join(dir, `${hash}.json`)
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(`${f}.tmp`, text)
    fs.renameSync(`${f}.tmp`, f)
  }
  used.add(hash)
  return hash
}

// the session as written: its parts out (each once), { $part } in their place
function pack(chat, dir, used) {
  const snap = (x) => {
    if (!x || x.$part) return x
    let hash = known.get(x)
    if (hash) used.add(hash)
    else known.set(x, (hash = putPart(dir, x, used)))
    return { $part: hash }
  }
  const files = (fl) => {
    if (!fl) return fl
    const seen = known.get(fl) ?? new Map()
    known.set(fl, seen)
    const out = {}
    for (const [rel, v] of Object.entries(fl)) {
      if (typeof v !== 'string' || v.length < PART_MIN) {
        out[rel] = v
        continue
      }
      let k = seen.get(rel)
      if (k?.len === v.length) used.add(k.hash)
      else seen.set(rel, (k = { len: v.length, hash: putPart(dir, v, used) }))
      out[rel] = { $part: k.hash }
    }
    return out
  }
  const turns = (ts) => ts?.map((t) => (t.files ? { ...t, files: files(t.files) } : t))
  const state = (st) => st && { ...st, snapshots: st.snapshots?.map(snap), turns: turns(st.turns) }
  return { ...state(chat), branches: chat.branches?.map((b) => ({ ...b, state: state(b.state), turns: turns(b.turns) })) }
}

// the parts read back in (and remembered as parts, so the next save doesn't write them again)
function unpack(chat, dir, { snapshots = true } = {}) {
  const read = (hash) => JSON.parse(fs.readFileSync(path.join(dir, `${hash}.json`), 'utf8'))
  const snap = (x) => {
    if (!x?.$part || !snapshots) return x
    const v = read(x.$part)
    known.set(v, x.$part)
    return v
  }
  const files = (fl) => {
    if (!fl) return
    const seen = new Map()
    for (const [rel, v] of Object.entries(fl)) if (v?.$part) seen.set(rel, { len: (fl[rel] = read(v.$part)).length, hash: v.$part })
    known.set(fl, seen)
  }
  const state = (st) => {
    if (!st) return
    if (st.snapshots) st.snapshots = st.snapshots.map(snap)
    for (const t of st.turns ?? []) files(t.files)
  }
  state(chat)
  for (const b of chat.branches ?? []) state(b.state), b.turns?.forEach((t) => files(t.files))
  return chat
}

// A session file read whole (its parts in), or null. snapshots: false leaves those out (not needed
// to list it or to find a file's versions).
export function readChatFile(file, opts) {
  try {
    return unpack(JSON.parse(fs.readFileSync(file, 'utf8')), partsOf(file), opts)
  } catch {
    return null
  }
}

export function saveChat(chat) {
  const legacy = path.join(LEGACY, `${chat.id}.json`)
  let dir = LEGACY
  try {
    dir = dirOf(chat.root)
  } catch {} // a folder that can't be written (read-only, gone): the global one
  const file = path.join(dir, `${chat.id}.json`)
  const first = chat.turns[0] ?? chat.branches?.[0]?.state.turns[0] // gone back to the start: its branches remain
  if (!first) {
    fs.rmSync(path.join(HOME, 'outputs', chat.id), { recursive: true, force: true }) // its saved tool output goes with it
    fs.rmSync(legacy, { force: true })
    fs.rmSync(partsOf(file), { recursive: true, force: true })
    return fs.rmSync(file, { force: true }) // nothing (left) worth keeping
  }
  chat.updated = new Date().toISOString()
  chat.title = chat.name || first.task.split('\n')[0].slice(0, 80) // its name (/rename), else the first message, even after a rewind
  const write = (to) => {
    const used = new Set()
    const text = JSON.stringify(pack(chat, partsOf(to), used))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.writeFileSync(`${to}.tmp`, text, { mode: 0o600 })
    fs.renameSync(`${to}.tmp`, to) // whole or not at all: a crash mid-write leaves the last save
    // parts nothing points to any more (rewound past, a branch let go): gone
    for (const f of fs.existsSync(partsOf(to)) ? fs.readdirSync(partsOf(to)) : []) if (!used.has(f.replace(/\.json(\.tmp)?$/, ''))) fs.rmSync(path.join(partsOf(to), f), { force: true })
  }
  try {
    write(file)
  } catch {
    dir = LEGACY
    write(legacy)
  }
  if (dir !== LEGACY) fs.rmSync(legacy, { force: true }) // an older session, now moved into its project
  const index = readJson(INDEX, {})
  if (index[chat.id] !== dir) writeJson(INDEX, { ...index, [chat.id]: dir })
}

// /fork: a copy of the chat to go on with (the original stays as it is, in /resume).
export function forkChat(chat) {
  const copy = { ...structuredClone(chat), id: newChat(chat.root).id, created: new Date().toISOString() }
  copy.name = `${chat.name || chat.title || 'chat'} (fork)`
  return copy
}

// The conversation as the model saw it, for /export: [{ role, text, tools: [{ name, args, result }] }].
function entries(chat) {
  const text = (c) => (Array.isArray(c) ? c.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n') : String(c ?? ''))
  if (!chat.messages?.length) return chat.history.flatMap((h) => [{ role: 'user', text: h.task }, { role: 'assistant', text: h.answer }])
  const out = []
  const calls = new Map()
  for (const m of chat.messages.slice(1)) {
    if (m.role === 'tool') {
      const t = calls.get(m.tool_call_id)
      if (t) t.result = text(m.content)
      continue
    }
    const e = { role: m.role, text: text(m.content).trim(), tools: (m.tool_calls ?? []).map((t) => ({ name: t.function.name, args: t.function.arguments })) }
    m.tool_calls?.forEach((t, i) => calls.set(t.id, e.tools[i]))
    if (e.text || e.tools.length) out.push(e)
  }
  return out
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch])
const fence = (s) => { const f = '`'.repeat(Math.max(3, ...[...String(s).matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${f}\n${s}\n${f}` }

// format: 'md', 'html' or 'json' (the whole session file)
export function exportChat(chat, format, model = '') {
  if (format === 'json') return JSON.stringify(chat, null, 2) + '\n'
  const title = chat.name || chat.title || chat.turns[0]?.task.split('\n')[0] || 'HeartCode chat'
  const when = `${new Date(chat.created).toLocaleString()}${model ? ` · ${model}` : ''} · ${chat.root}`
  const list = entries(chat)
  if (format === 'md') {
    const body = list.map((e) => {
      const tools = e.tools.map((t) => `<details><summary>${t.name} ${esc(t.args.slice(0, 120))}</summary>\n\n${fence(t.result ?? '')}\n</details>`).join('\n')
      return [`## ${e.role === 'user' ? 'User' : 'HeartCode'}`, e.text, tools].filter(Boolean).join('\n\n')
    })
    return `# ${title}\n\n_${when}_\n\n${body.join('\n\n')}\n`
  }
  const body = list.map((e) => {
    const tools = e.tools.map((t) => `<details><summary><b>${esc(t.name)}</b> <code>${esc(t.args.slice(0, 160))}</code></summary><pre>${esc(t.result ?? '')}</pre></details>`).join('')
    return `<section class="${e.role}"><h2>${e.role === 'user' ? 'User' : 'HeartCode'}</h2>${e.text ? `<div class="text">${esc(e.text)}</div>` : ''}${tools}</section>`
  })
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>
:root { --bg: #fff; --fg: #1d1f23; --muted: #6b7080; --user: #f3f0ff; --line: #e3e5ea; --code: #f6f7f9 }
@media (prefers-color-scheme: dark) { :root { --bg: #16181d; --fg: #e6e8ec; --muted: #9aa0ad; --user: #241f36; --line: #2c3038; --code: #1e2127 } }
body { background: var(--bg); color: var(--fg); font: 15px/1.55 system-ui, sans-serif; max-width: 860px; margin: 0 auto; padding: 24px 16px }
header p { color: var(--muted); margin-top: -8px }
section { border-top: 1px solid var(--line); padding: 12px 0 }
section.user { background: var(--user); border-radius: 8px; padding: 12px 16px; border: 0; margin: 12px 0 }
h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 0 0 6px }
.text { white-space: pre-wrap; overflow-wrap: anywhere }
details { margin: 6px 0; font-size: 13px }
summary { cursor: pointer; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
pre { background: var(--code); padding: 10px; border-radius: 6px; overflow-x: auto; max-height: 400px; white-space: pre-wrap }
</style></head><body>
<header><h1>${esc(title)}</h1><p>${esc(when)}</p></header>
${body.join('\n')}
</body></html>
`
}

// One chat by its id, or null: in this folder's project, wherever the index last saw it, or the old place.
export function loadChat(id, root = process.cwd()) {
  if (!/^[\w.-]+$/.test(id)) return null
  const here = projectDir(projectOf(root), 'sessions')
  for (const dir of new Set([here, readJson(INDEX, {})[id], LEGACY].filter(Boolean))) {
    const chat = fs.existsSync(path.join(dir, `${id}.json`)) && readChatFile(path.join(dir, `${id}.json`))
    if (chat) return chat
  }
  return null
}

const chatsIn = (dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(dir, f), null))
  } catch {
    return []
  }
}

// This folder's chats, newest first: the project's own, and older ones still in the global place.
export function listChats(root) {
  const seen = new Set()
  return [...chatsIn(projectDir(projectOf(root), 'sessions')), ...chatsIn(LEGACY)]
    .filter((c) => c && c.root === root && (c.turns?.length || c.branches?.length) && !seen.has(c.id) && seen.add(c.id))
    .sort((a, b) => b.updated.localeCompare(a.updated))
}

// Puts files back as they were before turn `from` (later turns first, so the oldest copy wins).
// Returns the files touched.
export function restoreFiles(chat, from) {
  const touched = new Set()
  for (const turn of chat.turns.slice(from).reverse()) {
    for (const [rel, before] of Object.entries(turn.files)) {
      const abs = path.resolve(chat.root, rel)
      if (before === null) fs.rmSync(abs, { force: true })
      else {
        fs.mkdirSync(path.dirname(abs), { recursive: true })
        fs.writeFileSync(abs, before)
      }
      touched.add(rel)
    }
  }
  return [...touched]
}

export const ago = (iso) => {
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  const n = Math.floor(s < 3600 ? s / 60 : s < 86400 ? s / 3600 : s / 86400)
  return `${n} ${s < 3600 ? 'minute' : s < 86400 ? 'hour' : 'day'}${n === 1 ? '' : 's'} ago`
}
