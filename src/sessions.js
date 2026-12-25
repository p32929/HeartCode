// Saved conversations: one file per chat in the project's .heartcode/sessions, written after every
// message, so a chat can be resumed later and rewound to any earlier message (conversation, files,
// or both). It stays with the project; the folder ignores itself in git (conversations can hold
// secrets). Sessions from before (~/.heart/sessions) still list, and move over when next saved.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { HOME, projectDir, readJson, writeJson } from './config.js'
import { forget } from './snapshots.js'
import { readPart, hasPart, writePart, sweepParts, dropParts, markNewer, NEWER } from './parts.js'
import { work } from './work.js'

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
// A part is written as plain JSON (a save never waits), then gzipped beside the work, in a worker (packSoon;
// parts.js says where it goes, how nothing is lost on the way, and how older HeartCodes are kept from harm).
// Every part is read through parts.js readPart, plain or compressed.
export const LOG_CHUNK = 2000 // the screen's log goes in parts of this many lines
export const PH = '\u2065' // a screen line not read yet: a part opened lazily is this, LOG_CHUNK times, until it's needed (ui.js)
const KEEP_LOADED = 2 // lazily opened: the last parts are read at once (the screen shows the end)
const PART_MIN = 4096 // a file copy smaller than this stays in the session's file
const lazyArr = new WeakMap() // a log array with unread parts → its { size, ph, load(n) } (ui.js reads them as the screen gets there)
const lazyRaw = new WeakMap() // a lazily opened chat → { snapshots, branches } as read from its file, until they're read in (their parts are, when something asks)
const known = new WeakMap() // what's already a part: a snapshot → its hash; a turn's files → Map(rel → { len, hash })
const partsOf = (file) => file.replace(/\.json$/, '.parts')
export const MSG_CHUNK = 40 // the conversation's messages go in parts of this many (the newest stay in the session's file)
// what a message was when its chunk was written: itself and the parts of it that get replaced (a result shortened, its
// thinking dropped, a call's arguments mended); any of them different, and the chunk is written again
const msgSig = (m) => [m, m?.content, m?.reasoning_content, m?.tool_calls, ...(m?.tool_calls ?? []).flatMap((c) => [c, c?.function?.name, c?.function?.arguments])]
const sameSig = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// A session's plain parts gzipped, in a worker, after the save that wrote one (never in its way). One worker at a
// time; packed(): resolves when none is left to do (a program's run waits for it before it ends; the tests).
// HEART_NO_GZ=1: parts stay plain (the tests of the plain format)
const toPack = new Set()
let packing = null
function packSoon(dir) {
  if (process.env.HEART_NO_GZ === '1') return
  toPack.add(dir)
  packing ??= (async () => {
    await new Promise((r) => setImmediate(r)) // the save first
    while (toPack.size) {
      const dirs = [...toPack]
      toPack.clear()
      await work('gzparts', { dirs }, { unref: true }).catch(() => {}) // not done: they stay plain, read as they are; the next save asks again
    }
    packing = null
  })()
}
export const packed = () => packing ?? Promise.resolve()

function putPart(dir, value, used) {
  const text = JSON.stringify(value)
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 24)
  if (!hasPart(dir, hash)) writePart(dir, hash, text) && packSoon(dir)
  used.add(hash)
  return hash
}

// the session as written: its parts out (each once), { $part } in their place. A branch never
// changes once left: it's a part of its own (its parts inside), so a save doesn't write it again.
function pack(chat, dir, outer) {
  const used = outer
  const here = (hash) => hasPart(dir, hash) // a part known from another folder (a chat moved into its project): written here again
  const snap = (x, u) => {
    if (!x) return x
    if (x.$part && !here(x.$part) && Object.getOwnPropertyDescriptor(x, 'messages')?.get) return { $part: putPart(dir, { messages: x.messages, history: x.history }, u) } // shelved in another folder (the session is written here now): its part here too
    if (x.$part) return u.add(x.$part), x // not read in: still its part
    let hash = known.get(x)
    if (here(hash)) u.add(hash)
    else known.set(x, (hash = putPart(dir, x, u)))
    return { $part: hash }
  }
  const files = (fl, u) => {
    if (!fl) return fl
    const seen = known.get(fl) ?? new Map()
    known.set(fl, seen)
    const out = {}
    for (const [rel, v] of Object.entries(fl)) {
      if (typeof v !== 'string' || v.length < PART_MIN) {
        if (v?.$part) u.add(v.$part)
        out[rel] = v
        continue
      }
      let k = seen.get(rel)
      if (k?.len === v.length && here(k.hash)) u.add(k.hash)
      else seen.set(rel, (k = { len: v.length, hash: putPart(dir, v, u) }))
      out[rel] = { $part: k.hash }
    }
    return out
  }
  const turns = (ts, u) => ts?.map((t) => (t.files ? { ...t, files: files(t.files, u) } : t))
  // the conversation: in chunks of MSG_CHUNK messages, each a part written once; the newest ones stay in the session's
  // file (they still change: a result shortened later, the next step). A session of tens of MB (screenshots, long
  // results) was written whole every few seconds while it worked. A chunk whose messages changed is written again.
  const msgs = (list, u) => {
    if (!Array.isArray(list) || list.length < MSG_CHUNK * 2) return list
    const was = known.get(list) ?? []
    const out = []
    let i = 0
    for (; i + MSG_CHUNK <= list.length - MSG_CHUNK; i += MSG_CHUNK) {
      const n = i / MSG_CHUNK
      const chunk = list.slice(i, i + MSG_CHUNK)
      const sig = chunk.map(msgSig)
      if (!(here(was[n]?.hash) && was[n].sig.length === sig.length && was[n].sig.every((x, j) => sameSig(x, sig[j])))) was[n] = { sig, hash: putPart(dir, chunk, u) }
      u.add(was[n].hash)
      out.push({ $msgs: was[n].hash })
    }
    was.length = i / MSG_CHUNK
    known.set(list, was)
    return [...out, ...list.slice(i)]
  }
  const state = (st, u, un) => st && { ...st, messages: msgs(st.messages, u), snapshots: (un?.snapshots ?? st.snapshots)?.map((x) => snap(x, u)), turns: turns(st.turns, u) }
  const branch = (b) => {
    if (b.$branch) return (used.add(b.$branch), (used.partial = true), b) // not read in (what it keeps in parts is unknown): left as it is, and nothing swept this time
    let k = known.get(b)
    if (!here(k?.hash)) {
      const inner = new Set()
      const hash = putPart(dir, { ...b, state: b.state && { ...state(b.state, inner), log: log(b.state.log, inner) }, turns: turns(b.turns, inner), tip: files(b.tip, inner) }, inner)
      known.set(b, (k = { hash, inner }))
    }
    for (const h of k.inner) used.add(h)
    return { $branch: k.hash }
  }
  // the screen's log: in chunks of LOG_CHUNK lines, a full one a part (written once: only the last
  // lines change); a chat of 100,000 lines was written whole every few seconds while it worked
  const log = (lines, used = outer) => {
    if (!Array.isArray(lines) || lines.length < LOG_CHUNK) return lines
    const was = known.get(lines) ?? []
    const out = []
    let i = 0
    for (; i + LOG_CHUNK <= lines.length; i += LOG_CHUNK) {
      const n = i / LOG_CHUNK
      if (lines[i] === PH && here(was[n]?.hash)) {
        used.add(was[n].hash) // never read in this run: still the part it was
        out.push({ $log: was[n].hash })
        continue
      }
      if (!(here(was[n]?.hash) && was[n].lines.every((l, j) => l === lines[i + j]))) {
        const chunk = lines.slice(i, i + LOG_CHUNK).map((l) => (l === PH ? '' : l)) // (a part that's gone and was never read: blank)
        was[n] = { lines: chunk, hash: putPart(dir, chunk, used) }
      }
      used.add(was[n].hash)
      out.push({ $log: was[n].hash })
    }
    was.length = i / LOG_CHUNK
    known.set(lines, was)
    return [...out, ...lines.slice(i)]
  }
  const un = lazyRaw.get(chat)
  // the session's own log names one part more, after its chunks: NEWER, never data (parts.js). A HeartCode from before
  // compressed parts reads it when it opens the session, can't, and says so: it doesn't open a session whose parts it
  // can't find and save it without them
  const guarded = (lines) => {
    if (!used.size) return lines // a session with no parts: an older version reads all of it
    const out = Array.isArray(lines) ? lines : []
    const n = out.findIndex((l) => !l?.$log)
    used.add(NEWER)
    return [...out.slice(0, n < 0 ? out.length : n), { $log: NEWER }, ...(n < 0 ? [] : out.slice(n))]
  }
  const out = { ...state(chat, used, un), log: log(chat.log), branches: (un?.branches ?? chat.branches)?.map(branch) }
  out.log = guarded(out.log)
  return out
}

// the parts read back in (and remembered as parts, so the next save doesn't write them again)
function unpack(chat, dir, { snapshots = true, lazy = false } = {}) {
  // a part that's gone: that piece only (a file's earlier version: not known; a conversation from
  // before a compaction: empty), not the whole chat
  const read = (hash, gone) => readPart(dir, hash, gone) // plain or compressed, wherever the cleanup moved it (parts.js)
  if (Array.isArray(chat.log)) chat.log = chat.log.filter((l) => l?.$log !== NEWER) // (the marker for older versions: pack)
  const snap = (x) => {
    if (!x?.$part || !snapshots) return x
    const v = read(x.$part, { messages: null, history: [] })
    known.set(v, x.$part)
    return v
  }
  const files = (fl) => {
    if (!fl) return
    const seen = new Map()
    for (const [rel, v] of Object.entries(fl)) {
      if (!v?.$part) continue
      const text = read(v.$part)
      if (text === undefined) delete fl[rel]
      else seen.set(rel, { len: (fl[rel] = text).length, hash: v.$part })
    }
    known.set(fl, seen)
  }
  // a branch's log is in parts too (the same ones the session's own log uses)
  const unlog = (b) => {
    if (b.state?.log?.some((l) => l?.$log)) b.state.log = b.state.log.flatMap((l) => (l?.$log ? read(l.$log, []) : [l]))
  }
  // an old conversation kept for /rewind, read when one of its fields is: still just its part for a copy or a save
  const stub = (x) => {
    if (!x?.$part) return x
    const o = { $part: x.$part }
    let v
    for (const k of ['messages', 'history']) Object.defineProperty(o, k, { get: () => (v ??= read(x.$part, { messages: null, history: [] }))[k], enumerable: false, configurable: true })
    return o
  }
  // the conversation's chunks read back in (a chunk that's gone: those messages only)
  const unmsgs = (st) => {
    if (!st?.messages?.some?.((m) => m?.$msgs)) return
    const was = []
    const out = []
    for (const m of st.messages) {
      if (!m?.$msgs) out.push(m)
      else {
        const chunk = read(m.$msgs, [])
        if (chunk.length === MSG_CHUNK && out.length === was.length * MSG_CHUNK) was.push({ hash: m.$msgs, sig: chunk.map(msgSig) })
        out.push(...chunk)
      }
    }
    known.set(out, was) // the next save doesn't write them again
    st.messages = out
  }
  const state = (st) => {
    if (!st) return
    unmsgs(st)
    if (st.snapshots) st.snapshots = st.snapshots.map(snap)
    for (const t of st.turns ?? []) files(t.files)
  }
  if (lazy) {
    // the old conversations kept for /rewind and the branches kept for /tree: tens or hundreds of MB, read when one is asked for
    for (const key of ['snapshots', 'branches']) {
      const raw = chat[key]
      if (!raw?.length) continue
      const put = (v) => (delete lazyRaw.get(chat)[key], Object.defineProperty(chat, key, { value: v, writable: true, enumerable: true, configurable: true }))
      lazyRaw.set(chat, { ...lazyRaw.get(chat), [key]: raw })
      Object.defineProperty(chat, key, {
        configurable: true,
        enumerable: false, // (not in a spread or a copy until it's read: resolveChat first)
        get() {
          const v = key === 'snapshots' ? raw.map(stub) : raw.map((b) => (b.$branch ? read(b.$branch) : b)).filter(Boolean)
          if (key === 'branches') for (const b of v) unlog(b), state(b.state), b.turns?.forEach((t) => files(t.files)), files(b.tip)
          put(v)
          return v
        },
        set: put,
      })
    }
    unmsgs(chat)
    for (const t of chat.turns ?? []) files(t.files)
  } else state(chat)
  if (chat.log?.some((l) => l?.$log)) {
    // lazy: only the last parts are read now; the others are LOG_CHUNK placeholders, read when the screen gets to them
    const total = chat.log.filter((l) => l?.$log).length
    const was = []
    const out = []
    for (const l of chat.log) {
      if (!l?.$log) out.push(l)
      else {
        const n = was.length
        const lines = lazy && n < total - KEEP_LOADED ? null : read(l.$log, [])
        was.push({ hash: l.$log, lines })
        if (lines) out.push(...lines)
        else for (let k = 0; k < LOG_CHUNK; k++) out.push(PH)
      }
    }
    known.set(out, was) // what the next save needs not to write again
    chat.log = out
    if (lazy) {
      const part = (n) => {
        const lines = read(was[n].hash, []).slice(0, LOG_CHUNK)
        while (lines.length < LOG_CHUNK) lines.push('')
        return (was[n].lines = lines)
      }
      const loader = { size: LOG_CHUNK, ph: PH, load: part, dir, hashes: was.map((w) => w.hash) } // dir, hashes: the screen (on the main thread) reads a part itself (host.js)
      lazyArr.set(out, loader)
      Object.defineProperty(chat, 'lazyLog', { value: loader, enumerable: false })
    }
  }
  if (!lazy) {
    chat.branches = chat.branches?.map((b) => (b.$branch ? read(b.$branch) : b)).filter(Boolean)
    for (const b of chat.branches ?? []) unlog(b), state(b.state), b.turns?.forEach((t) => files(t.files)), files(b.tip)
  }
  return chat
}

// The branches of a lazily opened chat not read yet, as the list a new one can be added to (null: they're read in).
export const unreadBranches = (chat) => lazyRaw.get(chat)?.branches ?? null

// The first `end` lines of a log, cut without reading the parts before the one it ends in (those stay unread, and are
// the parts they were when saved). lazyOfLog(result) is what the screen reads the rest with.
export function sliceLog(lines, end) {
  const out = lines.slice(0, end)
  const L = lazyArr.get(lines)
  const was = known.get(lines)
  if (!L || !was) return out
  const n = Math.floor(end / LOG_CHUNK)
  if (out[n * LOG_CHUNK] === PH) out.splice(n * LOG_CHUNK, end - n * LOG_CHUNK, ...L.load(n).slice(0, end - n * LOG_CHUNK))
  known.set(out, was.slice(0, n))
  lazyArr.set(out, L)
  return out
}
export const lazyOfLog = (lines) => lazyArr.get(lines)

// A lazily opened chat with its snapshots and branches read in (before it's copied or written out whole).
export function resolveChat(chat) {
  for (const key of ['snapshots', 'branches']) if (lazyRaw.get(chat)?.[key]) void chat[key]
  return chat
}

// A session as read from its file, made the shape every reader counts on, once, here: an older version's, one edited
// by hand or cut short must open (with what is there) and not crash what reads it. null: not a session at all
function sound(chat) {
  if (!chat || typeof chat !== 'object' || Array.isArray(chat)) return null
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined) : [])
  const call = (t) => typeof t?.function?.name === 'string'
  const state = (st) => {
    if (!st || typeof st !== 'object') return
    if (st.messages) st.messages = list(st.messages).filter((m) => typeof m === 'object')
    for (const m of st.messages ?? []) if (m.tool_calls && !(Array.isArray(m.tool_calls) && m.tool_calls.every(call))) m.tool_calls = list(m.tool_calls).filter(call)
    st.turns = list(st.turns).filter((t) => typeof t === 'object')
    for (const t of st.turns) (t.task = String(t.task ?? '')), (t.files ??= {})
  }
  state(chat)
  for (const b of list(chat.branches)) state(b.state)
  chat.history = list(chat.history)
  if (chat.log) chat.log = list(chat.log)
  if (chat.todos) chat.todos = list(chat.todos)
  return chat
}

// A session file read whole (its parts in), or null. snapshots: false leaves those out (not needed
// to list it or to find a file's versions).
export function readChatFile(file, opts) {
  try {
    const chat = sound(JSON.parse(fs.readFileSync(file, 'utf8')))
    return chat && unpack(chat, partsOf(file), opts)
  } catch {
    return null
  }
}

// The conversation as it was before a compaction (kept for /rewind), put in its part at once and out of memory: what's
// left is a stand-in that reads it when one of its fields is asked for. A long session held every earlier conversation
// whole, each a model's window of text. A chat that isn't saved, or a folder that can't be written: kept as it is.
export function shelve(chat, value) {
  if (chat.unsaved) return value
  try {
    const dir = partsOf(path.join(dirOf(chat.root), `${chat.id}.json`))
    const hash = putPart(dir, value, new Set())
    const o = { $part: hash }
    const read = () => readPart(dir, hash)
    for (const k of ['messages', 'history']) Object.defineProperty(o, k, { get: () => { try { return read()[k] } catch { return k === 'messages' ? null : [] } }, enumerable: false, configurable: true })
    return o
  } catch {
    return value
  }
}

// A chat that's never written (a program's one-off run in a temp folder: nobody comes back to it)
export const neverSaved = (chat) => (Object.defineProperty(chat, 'unsaved', { value: true, enumerable: false, configurable: true }), chat)
const indexed = new Map() // id → the folder this run last put in the index for it (not read again at every save)
const metaSaid = new Map() // file → what this run last wrote in meta.json for it

export function saveChat(chat) {
  if (chat.unsaved) return
  const legacy = path.join(LEGACY, `${chat.id}.json`)
  let dir = LEGACY
  try {
    dir = dirOf(chat.root)
  } catch {} // a folder that can't be written (read-only, gone): the global one
  const file = path.join(dir, `${chat.id}.json`)
  const kept = unreadBranches(chat) ?? chat.branches
  const first = chat.turns[0] ?? kept?.find((b) => b.state)?.state.turns[0] // gone back to the start: its branches remain
  if (!first && !kept?.length) {
    forget(chat.root, chat.id) // its snapshots' names go too (snapshots.js)
    fs.rmSync(path.join(HOME, 'outputs', chat.id), { recursive: true, force: true }) // its saved tool output goes with it
    fs.rmSync(legacy, { force: true })
    dropParts(partsOf(file))
    return fs.rmSync(file, { force: true }) // nothing (left) worth keeping
  }
  chat.updated = new Date().toISOString()
  chat.title = chat.name || (first ? first.task.split('\n')[0].slice(0, 80) : chat.title) // its name (/rename), else the first message, even after a rewind
  const write = (to) => {
    const used = new Set()
    const text = JSON.stringify(pack(chat, partsOf(to), used))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    if (used.has(NEWER)) markNewer(partsOf(to))
    fs.writeFileSync(`${to}.tmp`, text, { mode: 0o600 })
    fs.renameSync(`${to}.tmp`, to) // whole or not at all: a crash mid-write leaves the last save
    // parts nothing points to any more (rewound past, a branch let go): gone
    if (!used.partial) sweepParts(partsOf(to), used)
  }
  try {
    write(file)
  } catch {
    dir = LEGACY
    write(legacy)
  }
  setMeta(dir, chat)
  if (dir !== LEGACY) fs.rmSync(legacy, { force: true }) // an older session, now moved into its project
  if (dir !== LEGACY && !chat.num) chat.num = numbers(chat.root)[chat.id] ?? null // its number, from its first save
  // the index is read again only when it changed since (another HeartCode's save, a cleanup): this one's line is put back if it went
  const at = ((st) => (st ? `${st.mtimeMs}:${st.size}` : ''))(fs.statSync(INDEX, { throwIfNoEntry: false }))
  if (indexed.get(chat.id) === `${dir}\n${at}`) return
  const index = readJson(INDEX, {})
  if (index[chat.id] !== dir) writeJson(INDEX, { ...index, [chat.id]: dir })
  indexed.set(chat.id, `${dir}\n${((st) => (st ? `${st.mtimeMs}:${st.size}` : ''))(fs.statSync(INDEX, { throwIfNoEntry: false }))}`)
}

// /fork: a copy of the chat to go on with (the original stays as it is, in /resume).
export function forkChat(chat) {
  const src = resolveChat(chat)
  const copy = { ...structuredClone(src), id: newChat(chat.root).id, num: undefined, created: new Date().toISOString() } // its own number when saved
  // the old conversations kept for /rewind are shared as they are (never changed once made): one that's a stand-in
  // for its part copies as the part's name only, and the part is in the original's folder (pack writes it in the copy's)
  if (src.snapshots) copy.snapshots = src.snapshots.slice()
  copy.branches?.forEach((b, i) => src.branches[i]?.state?.snapshots && (b.state.snapshots = src.branches[i].state.snapshots.slice()))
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
  if (format === 'json') return JSON.stringify(resolveChat(chat), null, 2) + '\n'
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

// A folder's sessions are numbered 1, 2, 3… in the order they began (numbers.json beside them, id →
// number): the number /resume and the header show, and --resume takes. One not numbered yet gets the
// next (the ids start with the time, so older ones come first).
const NUMBERS = 'numbers.json'
const IS_ID = /^\d{14}-[a-z0-9]+$/
export function numbers(root) {
  const dir = projectDir(projectOf(root), 'sessions')
  const map = readJson(path.join(dir, NUMBERS), {})
  let ids = []
  try {
    ids = fs.readdirSync(dir).map((f) => f.replace(/\.json$/, '')).filter((f) => IS_ID.test(f)).sort()
  } catch {
    return map // no sessions here yet
  }
  let next = Math.max(0, ...Object.values(map)) + 1
  const fresh = ids.filter((id) => !(id in map))
  for (const id of fresh) map[id] = next++
  if (fresh.length) writeJson(path.join(dir, NUMBERS), map)
  return map
}
const numbered = (chat, root) => (chat && !chat.num && (chat.num = numbers(root)[chat.id]), chat)

// What /resume and "continue?" show of each session (its title, when, how many messages), kept in
// meta.json beside them, each with the size and time of the file it came from: the list opens without
// reading the sessions themselves (tens of MB each). A file that changed, or has no entry, is read once.
const META = 'meta.json'
const stampOf = (file) => {
  try {
    const st = fs.statSync(file)
    return `${st.size}-${Math.round(st.mtimeMs)}`
  } catch {
    return null
  }
}
const metaOf = (c) => ({ id: c.id, root: c.root, title: c.title, name: c.name, created: c.created, updated: c.updated, num: c.num, count: c.turns?.length ?? 0, branches: (lazyRaw.get(c)?.branches ?? c.branches)?.length ?? 0 })
function setMeta(dir, chat) {
  const file = path.join(dir, META)
  // the same title, count and branches as this run last wrote: not written again at every save while it works (the
  // list reads a session whose file changed since, once, and writes its line then: metas)
  const { updated, ...now } = metaOf(chat)
  const said = JSON.stringify(now)
  const key = path.join(dir, chat.id)
  if (metaSaid.get(key) === said) return
  metaSaid.set(key, said)
  try {
    writeJson(file, { ...readJson(file, {}), [chat.id]: { stamp: stampOf(path.join(dir, `${chat.id}.json`)), ...metaOf(chat) } })
  } catch {} // only a shortcut: the list reads the session itself without it
}
function metas(dir) {
  let files
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== META && f !== NUMBERS)
  } catch {
    return []
  }
  const all = readJson(path.join(dir, META), {})
  let changed = Object.keys(all).some((id) => !files.includes(`${id}.json`))
  const out = []
  const kept = {}
  for (const f of files) {
    const id = f.slice(0, -5)
    const stamp = stampOf(path.join(dir, f))
    let m = all[id] ?? undefined
    if (m?.stamp !== stamp) {
      const c = readJson(path.join(dir, f), null) // (not the parts: the list needs none of them)
      m = { stamp, ...(c ? metaOf(c) : { bad: true }) } // one that can't be read isn't tried again until it changes
      changed = true
    }
    kept[id] = m
    if (!m.bad) out.push({ ...m, id, title: String(m.title ?? ''), updated: String(m.updated ?? m.created ?? '') })
  }
  if (changed) try { writeJson(path.join(dir, META), kept) } catch {}
  return out
}

// A session's file in this folder's project, wherever the index last saw it, or the old place.
function chatFile(id, root) {
  id = String(id ?? '')
  if (/^#?\d{1,6}$/.test(id)) id = Object.entries(numbers(root)).find(([, n]) => n === Number(id.replace('#', '')))?.[0] ?? ''
  if (!/^[\w.-]+$/.test(id)) return null
  const here = projectDir(projectOf(root), 'sessions')
  return [...new Set([here, readJson(INDEX, {})[id], LEGACY].filter(Boolean))].map((dir) => path.join(dir, `${id}.json`)).find((f) => fs.existsSync(f)) ?? null
}

// The session's id and folder (and number) without reading it, or null: enough to know it's there and where it was.
export function chatInfo(id, root = process.cwd()) {
  const file = chatFile(id, root)
  if (!file) return null
  const m = metas(path.dirname(file)).find((x) => x.id === path.basename(file, '.json'))
  return m ? numbered({ ...m }, root) : null
}

// One chat by its id or its number in this folder, or null: in this folder's project, wherever the index
// last saw it, or the old place. lazy: the screen's earlier parts are read when they're needed (ui.js).
export function loadChat(id, root = process.cwd(), opts) {
  const file = chatFile(id, root)
  const chat = file && readChatFile(file, opts)
  return chat ? numbered(chat, root) : null
}

// This folder's chats, newest first, as listed (id, title, updated, num, count of messages…): not the
// conversations themselves (loadChat reads one).
export function listChats(root) {
  const seen = new Set()
  return [...metas(projectDir(projectOf(root), 'sessions')), ...metas(LEGACY)]
    .filter((c) => c.root === root && (c.count || c.branches) && !seen.has(c.id) && seen.add(c.id))
    .map((c) => numbered({ ...c }, root))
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
