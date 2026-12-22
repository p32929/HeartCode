// The cleanup after an update, once (TIDY: its version; a later one runs it again): what older HeartCodes left behind
// and this one no longer makes. In a worker (work.js "tidy"), a person's session or a program's run alike (one that
// only ever runs `heartcode -p` gets no other cleanup). One HeartCode at a time (tidy.lock); done: tidy.json. Killed
// half way, the next start does it again: every step leaves things whole and is safe to repeat.
//   1. a program's one-off runs in a temp folder (`heartcode -p` asked a side question there): their session files go,
//      with their parts and saved outputs; meta.json and numbers.json beside them follow; sessions.json loses the
//      entries whose file is gone. Sessions in a project's own folder are never deleted here.
//   2. a session file that can't be opened at all (bigger than a string can be, or not JSON) and wasn't touched for a
//      week: it was never listed, and nothing could read it.
//   3. in every session: an image in the conversation becomes the line saying where it's saved (images.js), but only
//      when that very file is still on disk (the same bytes); the newest few stay, as in a running session. The old
//      conversations kept for /rewind and the branches kept for /tree too; a branch saved before the screen's log went
//      in parts gets it in parts (the same ones the other branches use). The session's file is written whole (a temp
//      file, renamed), then each part that changed becomes a pointer to its new one ({ $moved }): a HeartCode that
//      still has the session open goes on finding it.
//   4. a model's profile that holds nothing (only what models.dev says, made again when asked: holdsNothing).
// Plain code: no other part of HeartCode but the temp-folder test and the image rule.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { constants } from 'node:buffer'
import { isTemp } from './snapstore.js'
import { pointImages, imageBytes } from './images.js'

export const TIDY = 1
const HOUR = 3600_000
const WEEK = 7 * 24 * HOUR
const IS_ID = /^\d{14}-[a-z0-9]{4}$/ // an id HeartCode made itself (sessions.js newChat): one a program named (--session-id) is its own
const OWN = new Set(['meta.json', 'numbers.json'])

// A profile that holds nothing of its own: only what models.dev says of the model (or the plain assumptions for one it
// doesn't know), which profileFrom (probe.js) makes again whenever it's asked. Such a profile isn't written (a file each
// for thousands of models); one with anything learned here (a measured window, a token ratio, a provider's refusals,
// an image test) or set by hand is, and is never removed.
const DERIVED = new Set(['version', 'model', 'baseUrl', 'source', 'at', 'usage', 'context', 'contextGuessed', 'known'])
export const holdsNothing = (p) => Boolean(p) && typeof p === 'object' && (p.source === 'models.dev' || p.source === 'assumed') && Object.keys(p).every((k) => DERIVED.has(k))

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}
const list = (dir) => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
const sizeOf = (p) => {
  const st = fs.lstatSync(p, { throwIfNoEntry: false })
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  return list(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0)
}
let seq = 0
// whole or not at all
function writeWhole(file, text, mode) {
  const tmp = `${file}.${process.pid}-${++seq}.tidy.tmp`
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined)
  fs.renameSync(tmp, file)
}
const sha = (data) => crypto.createHash('sha1').update(data).digest('hex')
const alive = (pid) => {
  try {
    return process.kill(pid, 0), true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
// One cleanup at a time over all of HeartCode's processes: release() when got, null when another has it. A lock whose
// process is gone (a run killed half way), or left for hours, is taken over.
export function tidyLock(home) {
  const file = path.join(home, 'tidy.lock')
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, `${process.pid} ${Date.now()}`, { flag: 'wx' })
      return () => fs.rmSync(file, { force: true })
    } catch (e) {
      if (e.code !== 'EEXIST') return null
    }
    try {
      const pid = Number(fs.readFileSync(file, 'utf8').split(' ')[0])
      if (alive(pid) && Date.now() - fs.statSync(file).mtimeMs < 6 * HOUR) return null
    } catch {}
    fs.rmSync(file, { force: true })
  }
  return null
}

// The folders sessions are in: the ones the index knows, the old place, and the temp folders' own (a run there)
function sessionDirs(home, tempOf) {
  const index = readJson(path.join(home, 'sessions.json'), {}) ?? {}
  const dirs = new Set(Object.values(index).filter((d) => typeof d === 'string').map((d) => path.resolve(d)))
  for (const t of new Set([os.tmpdir(), fs.realpathSync.native(os.tmpdir())])) if (tempOf(t) && fs.existsSync(path.join(t, '.heartcode', 'sessions'))) dirs.add(path.join(t, '.heartcode', 'sessions'))
  return [...dirs]
}
// the project a sessions folder belongs to (<project>/.heartcode/sessions), or null (the old place: ~/.heart/sessions)
const projectOf = (dir) => (path.basename(dir) === 'sessions' && path.basename(path.dirname(dir)) === '.heartcode' ? path.dirname(path.dirname(dir)) : null)
const sessionFiles = (dir) => list(dir).filter((f) => f.endsWith('.json') && !OWN.has(f))
const partsOf = (file) => file.replace(/\.json$/, '.parts')

// a session with everything kept for it (its parts, its saved outputs) deleted: the bytes freed
function dropSession(home, dir, id) {
  const file = path.join(dir, `${id}.json`)
  const all = [file, partsOf(file), path.join(home, 'outputs', id)]
  const freed = all.reduce((n, p) => n + sizeOf(p), 0)
  for (const p of all) fs.rmSync(p, { recursive: true, force: true })
  return freed
}
// meta.json and numbers.json beside the sessions, without the ones that went
function forget(dir, ids) {
  let freed = 0
  for (const name of OWN) {
    const file = path.join(dir, name)
    const all = readJson(file, null)
    if (!all || typeof all !== 'object' || !ids.some((id) => id in all)) continue
    const was = sizeOf(file)
    for (const id of ids) delete all[id]
    writeWhole(file, JSON.stringify(all, null, 2) + '\n', 0o600)
    freed += was - sizeOf(file)
  }
  return freed
}
// A program's one-off run: an id HeartCode made, one message at most, never rewound or compacted or named, and no
// screen (a person's session has its screen's lines in it)
const oneOff = (id, c) => IS_ID.test(id) && (c.turns?.length ?? 0) <= 1 && !c.branches?.length && !c.snapshots?.length && !c.name && !(c.log ?? []).some((l) => l)

// A session's images that are still on disk become pointers; its old branches get their log in parts. Returns the
// bytes freed (0: nothing to do, or it was written to meanwhile and is left for the next time).
function leaner(home, file, c, stamp, { chunk, pointer }) {
  const id = path.basename(file, '.json')
  const parts = partsOf(file)
  const partFile = (h) => path.join(parts, `${h}.json`)
  // the saved images of this session, by size: an image in the conversation is one of them when its bytes are the same
  let bySize = null
  const saved = (n) => {
    if (!bySize) {
      bySize = new Map()
      const dir = path.join(home, 'outputs', id)
      for (const f of list(dir)) {
        const st = fs.statSync(path.join(dir, f), { throwIfNoEntry: false })
        if (st?.isFile() && /\.(png|jpe?g|gif|webp)$/i.test(f)) bySize.set(st.size, [...(bySize.get(st.size) ?? []), path.join(dir, f)])
      }
    }
    return bySize.get(n) ?? []
  }
  const named = (m) => m.content.filter((p) => p?.type === 'text' && typeof p.text === 'string').flatMap((p) => [...p.text.matchAll(/((?:[A-Za-z]:[\\/]|\/)[^\s"'`),]+\.(?:png|jpe?g|gif|webp))/gi)].map((x) => x[1]))
  const fileOf = (p, m) => {
    const got = imageBytes(p)
    if (!got) return ''
    const h = sha(got.data)
    for (const f of [p.file, ...saved(got.data.length), ...named(m)]) {
      try {
        if (f && fs.statSync(f).size === got.data.length && sha(fs.readFileSync(f)) === h) return f
      } catch {}
    }
    return '' // not on disk any more: the image stays in the conversation
  }
  const point = (messages) => pointImages(messages, { keep: 4, most: 4, fileOf, text: (f) => pointer.replace('\0', f) }) > 0
  const made = [] // parts written now
  const moved = new Map() // a part's name → its new one (itself: unchanged)
  const retired = [] // [old, new]
  const put = (value) => {
    const text = JSON.stringify(value)
    const h = sha(text).slice(0, 24)
    if (!fs.existsSync(partFile(h))) (fs.mkdirSync(parts, { recursive: true }), writeWhole(partFile(h), text), made.push(h))
    return h
  }
  // a part changed by `change` (true when it did): written under its new name; the old one is pointed at it later
  const move = (h, change) => {
    if (moved.has(h)) return moved.get(h)
    moved.set(h, h)
    let v
    try {
      v = JSON.parse(fs.readFileSync(partFile(h), 'utf8'))
    } catch {
      return h // gone, or too big to read: left as it is
    }
    if (v?.$moved) return moved.set(h, v.$moved), v.$moved // an earlier cleanup stopped before the session's file was written
    if (!change(v)) return h
    const now = put(v)
    if (now !== h) (moved.set(h, now), retired.push([h, now]))
    return now
  }
  const state = (st) => {
    if (!st || typeof st !== 'object') return false
    let changed = point(st.messages)
    if (Array.isArray(st.snapshots)) {
      st.snapshots = st.snapshots.map((x) => {
        if (!x?.$part) return x && point(x.messages) && (changed = true), x
        const now = move(x.$part, (o) => point(o?.messages))
        return now === x.$part ? x : ((changed = true), { $part: now })
      })
    }
    return changed
  }
  const branch = (b) => {
    if (!b || typeof b !== 'object') return false
    let changed = state(b.state)
    const lines = b.state?.log
    if (chunk > 0 && Array.isArray(lines) && lines.length >= chunk && lines.every((l) => typeof l === 'string')) {
      const out = []
      let i = 0
      for (; i + chunk <= lines.length; i += chunk) out.push({ $log: put(lines.slice(i, i + chunk)) })
      b.state.log = [...out, ...lines.slice(i)]
      changed = true
    }
    return changed
  }
  let changed = state(c)
  if (Array.isArray(c.branches)) {
    c.branches = c.branches.map((b) => {
      if (!b?.$branch) return branch(b) && (changed = true), b
      const now = move(b.$branch, branch)
      return now === b.$branch ? b : ((changed = true), { $branch: now })
    })
  }
  if (!changed) return 0
  const before = sizeOf(file) + sizeOf(parts)
  const st = fs.statSync(file, { throwIfNoEntry: false })
  if (!st || `${st.size}:${st.mtimeMs}` !== stamp) {
    for (const h of made) fs.rmSync(partFile(h), { force: true }) // a HeartCode wrote to it meanwhile: left as it was
    return 0
  }
  writeWhole(file, JSON.stringify(c), 0o600)
  for (const [old, now] of retired) writeWhole(partFile(old), JSON.stringify({ $moved: now }))
  return Math.max(0, before - sizeOf(file) - sizeOf(parts))
}

// tempOf, now: the tests'. chunk: the lines in a part of the screen's log (sessions.js LOG_CHUNK); pointer: the line an
// image becomes, with \0 where its file goes (prompts: agent/image-cut). Returns { ran, freed, did } or { skipped }.
export async function tidy({ home, chunk = 0, pointer = '', tempOf = isTemp, now = Date.now(), force = false }) {
  const marker = path.join(home, 'tidy.json')
  if (!force && (readJson(marker, null)?.v ?? 0) >= TIDY) return { skipped: 'done' }
  if (!fs.existsSync(home)) return { skipped: 'no folder' }
  const release = tidyLock(home)
  if (!release) return { skipped: 'another HeartCode is cleaning up' }
  const did = { runs: 0, unreadable: 0, sessions: 0, profiles: 0, index: 0 }
  let freed = 0
  try {
    const dirs = sessionDirs(home, tempOf)
    // 1. one-off runs in temp folders
    for (const dir of dirs) {
      const root = projectOf(dir)
      if (!root || !tempOf(root)) continue
      const gone = []
      for (const f of sessionFiles(dir)) {
        const file = path.join(dir, f)
        const st = fs.statSync(file, { throwIfNoEntry: false })
        if (!st?.isFile() || now - st.mtimeMs < HOUR || st.size > constants.MAX_STRING_LENGTH) continue // (a run going on, or just over)
        const c = readJson(file, null)
        if (!c || typeof c !== 'object' || !oneOff(f.slice(0, -5), c)) continue
        freed += dropSession(home, dir, f.slice(0, -5))
        gone.push(f.slice(0, -5))
      }
      did.runs += gone.length
      // (their lines in meta.json and numbers.json too; and those of sessions that went some other way)
      const left = new Set(sessionFiles(dir).map((f) => f.slice(0, -5)))
      freed += forget(dir, [...new Set([...gone, ...[...OWN].flatMap((n) => Object.keys(readJson(path.join(dir, n), {}) ?? {}))])].filter((id) => !left.has(id)))
    }
    // 2. and 3. every session: one that can't be opened; its images and old branches
    for (const dir of [...new Set([...dirs, path.join(home, 'sessions')])]) {
      const dead = []
      for (const f of sessionFiles(dir)) {
        const file = path.join(dir, f)
        const st = fs.statSync(file, { throwIfNoEntry: false })
        if (!st?.isFile() || now - st.mtimeMs < HOUR) continue // in use, or just was
        let c = null
        let text = null
        if (st.size <= constants.MAX_STRING_LENGTH) {
          try {
            text = fs.readFileSync(file, 'utf8')
          } catch (e) {
            if (e.code !== 'ERR_STRING_TOO_LONG') continue // can't be looked at now: left
          }
        }
        try {
          c = text === null ? null : JSON.parse(text)
        } catch {}
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          if (now - st.mtimeMs < WEEK) continue
          freed += dropSession(home, dir, f.slice(0, -5))
          dead.push(f.slice(0, -5))
          continue
        }
        text = null
        try {
          const got = leaner(home, file, c, `${st.size}:${st.mtimeMs}`, { chunk, pointer })
          if (got) (did.sessions++, (freed += got))
        } catch {} // that session is left as it is
      }
      did.unreadable += dead.length
      if (dead.length) freed += forget(dir, dead)
    }
    // the index: the entries whose file is gone (a folder that can't be looked at, a disk not plugged in: kept)
    const indexFile = path.join(home, 'sessions.json')
    const index = readJson(indexFile, null)
    if (index && typeof index === 'object') {
      const was = sizeOf(indexFile)
      for (const [id, dir] of Object.entries(index)) {
        if (typeof dir !== 'string') continue
        const there = fs.existsSync(dir)
        if ((there && !fs.existsSync(path.join(dir, `${id}.json`))) || (!there && projectOf(dir) && tempOf(projectOf(dir)))) (delete index[id], did.index++)
      }
      if (did.index) (writeWhole(indexFile, JSON.stringify(index, null, 2) + '\n', 0o600), (freed += Math.max(0, was - sizeOf(indexFile))))
    }
    // 4. profiles that hold nothing (models.dev's word needs its list on disk to be made again)
    const prices = fs.existsSync(path.join(home, 'prices.json'))
    for (const f of list(path.join(home, 'models'))) {
      if (!f.endsWith('.json')) continue
      const file = path.join(home, 'models', f)
      const p = readJson(file, null)
      if (!holdsNothing(p) || (p.source === 'models.dev' && !prices)) continue
      freed += sizeOf(file)
      fs.rmSync(file, { force: true })
      did.profiles++
    }
    writeWhole(marker, JSON.stringify({ v: TIDY, at: new Date(now).toISOString(), freed, did, said: false }, null, 2) + '\n')
  } finally {
    release()
  }
  return { ran: true, freed, did }
}

// "1.3 GB", "70 MB"
export const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)
// What's said once, to a person, after the cleanup: only when what went is worth a line (WORTH), never "0 bytes"
export const WORTH = 10e6
export const tidyText = (freed) => (freed >= WORTH ? `HeartCode cleaned up ${sizeText(freed)} of old data it no longer needs · /settings → Disk use` : null)
